<template>
  <div class="app">
    <header class="bar">
      <div class="brand">
        <img class="logo" src="./assets/logo.png" alt="PDF随心截" />
        <div class="titles">
          <b>PDF随心截</b>
          <span class="sub">拖框选区域 → 勾选 → 导出 Word（纯图片）</span>
        </div>
      </div>
      <div class="actions">
        <span class="file">{{ pdfName || '未打开文件' }}<em v-if="pageCount"> · {{ pageCount }} 页</em></span>
        <span v-if="pageCount && !allLoaded" class="loadpill">加载中 {{ loadedNo }}/{{ totalNo }}</span>
        <span v-else-if="allLoaded" class="loadpill done">全部 {{ totalNo }} 页已加载</span>
        <button class="ghost" @click="pickFile">打开 PDF</button>
      </div>
    </header>

    <div v-if="message" class="toast">{{ message }}</div>

    <main class="body">
      <section class="viewer" ref="viewerEl">
        <div v-if="!pageCount && !busy" class="empty">
          <p>打开一个 PDF，然后在页面上按住鼠标拖动，框出要保留的区域。</p>
          <p class="dim">可以一页框多个，也可以跨页框很多个；最后勾选想要的框导出成 Word。</p>
        </div>
        <div v-if="busy" class="empty"><p>处理中，请稍候…</p></div>
        <div
          v-for="page in pages"
          :key="page.no"
          class="page"
          :data-no="page.no"
          :style="{ aspectRatio: page.w + ' / ' + page.h }"
          @pointerdown="startDraw(page.no, $event)"
        >
          <div class="page-tag">第 {{ page.no }} 页</div>
          <img v-if="page.url" :src="page.url" draggable="false" decoding="async" />
          <div v-else class="page-ph"><span>第 {{ page.no }} 页 · 加载中…</span></div>
          <div
            v-for="box in boxesOf(page.no)"
            :key="box.id"
            class="box"
            :class="{ selected: box.selected }"
            :style="rectStyle(box)"
            @pointerdown.stop="startEdit(box, 'move', $event)"
          >
            <span class="num">{{ indexOf(box) + 1 }}</span>
            <i class="handle nw" @pointerdown.stop="startEdit(box, 'nw', $event)"></i>
            <i class="handle ne" @pointerdown.stop="startEdit(box, 'ne', $event)"></i>
            <i class="handle sw" @pointerdown.stop="startEdit(box, 'sw', $event)"></i>
            <i class="handle se" @pointerdown.stop="startEdit(box, 'se', $event)"></i>
          </div>
          <div v-if="draft && draft.page === page.no" class="box draft" :style="rectStyle(draft)"></div>
        </div>
      </section>

      <aside class="side">
        <div class="side-head">
          <b>已框选 {{ boxes.length }} 个</b>
          <div class="mini-actions">
            <button class="mini" @click="selectAll">全选</button>
            <button class="mini" @click="selectNone">全不选</button>
            <button class="mini danger" @click="clearBoxes">清空</button>
          </div>
        </div>

        <div class="list">
          <div v-for="(box, i) in boxes" :key="box.id" class="row" :class="{ on: box.selected }">
            <input type="checkbox" v-model="box.selected" />
            <span class="idx">{{ i + 1 }}</span>
            <span class="meta">第 {{ box.page }} 页</span>
            <span class="size">{{ Math.round(box.w * 100) }}% × {{ Math.round(box.h * 100) }}%</span>
            <button class="mini" @click="removeBox(box)">删</button>
          </div>
          <div v-if="!boxes.length" class="hint">在左侧页面上拖出一个方框试试。</div>
        </div>

        <div class="opts">
          <label class="opt check">
            <input type="checkbox" v-model="onePerPage" />
            <span>每张图片单独一页</span>
          </label>
          <p class="hint">导出顺序：先按页码从上到下，再按框选先后排列。图片按 PDF 上的原始尺寸插入，超过 A4 版心宽度时等比缩小。</p>
          <button class="primary wide" @click="exportWord()" :disabled="!selectedBoxes.length || exporting">
            {{ exporting ? '正在导出…' : `导出 Word（${selectedBoxes.length}）` }}
          </button>
        </div>
      </aside>
    </main>

    <input ref="fileInput" type="file" accept="application/pdf" style="display: none" @change="onFileInput" />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from 'vue'
import { invoke } from '@tauri-apps/api/core'
import { open } from '@tauri-apps/plugin-dialog'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { openPdf, pageSizePt, renderPage } from './utils/pdf'
import { canvasToBytes, cropCanvas, type Region } from './utils/crop'
import { buildWord } from './utils/word'
import { isTauri, saveBinaryFile, toBase64, readPdfBytes, writeTextFile } from './utils/bridge'

interface Box extends Region {
  id: number
  page: number
  selected: boolean
}

interface PageView {
  no: number
  url: string
  w: number
  h: number
}

const DISPLAY_WIDTH = 900
const doc = shallowRef<PDFDocumentProxy | null>(null)
const pdfName = ref('')
const pages = ref<PageView[]>([])
const boxes = ref<Box[]>([])
const draft = ref<Box | null>(null)
const busy = ref(false)
const exporting = ref(false)
const message = ref('')
const onePerPage = ref(false)
const fileInput = ref<HTMLInputElement | null>(null)
let seq = 0

const pageCount = computed(() => pages.value.length)
const selectedBoxes = computed(() => boxes.value.filter((b) => b.selected))

const viewerEl = ref<HTMLElement | null>(null)
let observer: IntersectionObserver | null = null
const inFlight = new Set<number>()
const visibleNos = new Set<number>()
const loadingNo = ref(0)
const loadedNo = ref(0)
const totalNo = ref(0)
const allLoaded = ref(false)
let prefetchToken = 0
const bench: Record<string, number> = {}
let benchOn = false
let loadT0 = 0

async function ensurePage(no: number): Promise<void> {
  if (!doc.value) return
  const page = pages.value.find((p) => p.no === no)
  if (!page || page.url) return
  if (inFlight.has(no)) return
  inFlight.add(no)
  try {
    const canvas = await renderPage(doc.value, no, DISPLAY_WIDTH, 'display')
    if (no === 1 && loadT0) bench.page1 = Math.round(performance.now() - loadT0)
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.8)
    )
    const url = blob ? URL.createObjectURL(blob) : canvas.toDataURL('image/jpeg', 0.8)
    const target = pages.value.find((p) => p.no === no)
    if (target) {
      if (target.url.startsWith('blob:')) URL.revokeObjectURL(target.url)
      target.url = url
      target.w = canvas.width
      target.h = canvas.height
      loadedNo.value += 1
      if (benchOn && loadedNo.value % 10 === 0) {
        void writeTextFile(
          'C:\\Users\\gukai\\pdfshot-bench.json',
          JSON.stringify({ ...bench, pages: totalNo.value, loaded: loadedNo.value, at: Math.round(performance.now() - loadT0) })
        )
      }
    }
    canvas.width = 0
    canvas.height = 0
  } catch {
    // 单页渲染失败不影响其它页
  } finally {
    inFlight.delete(no)
  }
}

/**
 * 打开后就把所有页依次渲染完：可见页优先，其余按顺序补齐。
 * 全部完成后滚动到任何页都是现成的图，不会出现“慢慢加载”的占位。
 */
async function prefetchAll(): Promise<void> {
  const token = ++prefetchToken
  const total = pages.value.length
  for (let i = 1; i <= total; i += 1) {
    if (token !== prefetchToken) return
    const page = pages.value.find((p) => p.no === i)
    if (page?.url) continue
    loadingNo.value = i
    await ensurePage(i)
    // 每页之间让出主线程，保证拖动、滚动、画框都不卡
    await tick()
  }
  if (token === prefetchToken) {
    allLoaded.value = true
    loadingNo.value = 0
    message.value = `共 ${totalNo.value} 页，已全部加载完成`
    setTimeout(() => {
      if (message.value.endsWith('已全部加载完成')) message.value = ''
    }, 2500)
  }
}

function attachObserver(): void {
  observer?.disconnect()
  visibleNos.clear()
  if (typeof IntersectionObserver === 'undefined') return
  observer = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        const no = Number((entry.target as HTMLElement).dataset.no)
        if (!no) return
        if (entry.isIntersecting) {
          visibleNos.add(no)
          void ensurePage(no)
        } else {
          visibleNos.delete(no)
        }
      })
    },
    { root: viewerEl.value, rootMargin: '700px 0px' }
  )
  requestAnimationFrame(() => {
    viewerEl.value?.querySelectorAll('.page').forEach((el) => observer?.observe(el))
  })
}
function boxesOf(page: number): Box[] {
  return boxes.value.filter((b) => b.page === page)
}
function indexOf(box: Box): number {
  return boxes.value.findIndex((b) => b.id === box.id)
}
function rectStyle(box: Region): Record<string, string> {
  return {
    left: `${box.x * 100}%`,
    top: `${box.y * 100}%`,
    width: `${box.w * 100}%`,
    height: `${box.h * 100}%`
  }
}
function toggle(box: Box): void {
  box.selected = !box.selected
}
function removeBox(box: Box): void {
  boxes.value = boxes.value.filter((b) => b.id !== box.id)
}
function selectAll(): void {
  boxes.value.forEach((b) => (b.selected = true))
}
function selectNone(): void {
  boxes.value.forEach((b) => (b.selected = false))
}
function clearBoxes(): void {
  boxes.value = []
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

async function loadBytes(bytes: ArrayBuffer, name: string): Promise<void> {
  busy.value = true
  message.value = '正在解析 PDF…'
  const t0 = performance.now()
  loadT0 = t0
  try {
    const parsed = await openPdf(bytes)
    bench.parse = Math.round(performance.now() - t0)
    doc.value = parsed
    pdfName.value = name
    pages.value = []
    boxes.value = []
    visibleNos.clear()
    prefetchToken += 1

    // 先用前几页推算一个统一的比例做占位（几乎是瞬时的），
    // 真正渲染交给滚动时按需加载，页数再多也不会一次画完全部页面
    let ratio = 1.414
    try {
      const probe = Math.min(3, parsed.numPages)
      let sum = 0
      for (let i = 1; i <= probe; i += 1) {
        const size = await pageSizePt(parsed, i)
        sum += size.h / size.w
      }
      ratio = sum / probe
    } catch {
      // 拿不到尺寸就用 A4 比例占位
    }
    const placeholderH = Math.max(1, Math.round(DISPLAY_WIDTH * ratio))
    const list: PageView[] = []
    for (let i = 1; i <= parsed.numPages; i += 1) {
      list.push({ no: i, url: '', w: DISPLAY_WIDTH, h: placeholderH })
    }
    pages.value = list
    totalNo.value = parsed.numPages
    loadedNo.value = 0
    loadingNo.value = 0
    allLoaded.value = false
    message.value = `共 ${parsed.numPages} 页，正在把全部页面加载出来…`

    await tick()
    attachObserver()
    void ensurePage(1)
    for (let i = 2; i <= Math.min(3, parsed.numPages); i += 1) void ensurePage(i)
    if (benchOn) {
      const tProbe = performance.now()
      bench.probe = Math.round(tProbe - t0)
      setTimeout(() => {
        const el = viewerEl.value
        const info = {
          ...bench,
          totalUntilFirstView: Math.round(performance.now() - t0),
          pages: parsed.numPages,
          scrollTop: el ? Math.round(el.scrollTop) : -1,
          scrollHeight: el ? Math.round(el.scrollHeight) : -1,
          clientHeight: el ? Math.round(el.clientHeight) : -1
        }
        void writeTextFile('C:\\Users\\gukai\\pdfshot-bench.json', JSON.stringify(info))
      }, 1500)
    }
    // 打开后就在后台把剩下所有页渲染完（可见页优先），滚到哪页都是现成图
    void prefetchAll()
  } catch (error) {
    message.value = `打开失败：${(error as Error).message}`
  } finally {
    busy.value = false
  }
}

async function loadFromPath(path: string): Promise<void> {
  const t0 = performance.now()
  loadT0 = t0
  try {
    const size = await invoke<number>('file_size', { path })
    busy.value = true
    message.value = `正在读取 ${(size / 1048576).toFixed(size >= 10485760 ? 0 : 1)} MB…`
  } catch {
    // 拿不到大小就沿用通用提示
  }
  const bytes = await readPdfBytes(path)
  bench.read = Math.round(performance.now() - t0)
  await loadBytes(bytes, path.split(/[\\/]/).pop() || 'document.pdf')
  bench.total = Math.round(performance.now() - t0)
}

async function pickFile(): Promise<void> {
  if (!isTauri) {
    fileInput.value?.click()
    return
  }
  const picked = await open({ multiple: false, filters: [{ name: 'PDF', extensions: ['pdf'] }] })
  if (!picked) return
  await loadFromPath(picked as string)
}

async function onFileInput(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  await loadBytes(await file.arrayBuffer(), file.name)
  input.value = ''
}

let drawEl: HTMLElement | null = null
let startX = 0
let startY = 0

function startDraw(page: number, event: PointerEvent): void {
  if (!doc.value || busy.value) return
  const el = event.currentTarget as HTMLElement
  const rect = el.getBoundingClientRect()
  drawEl = el
  startX = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width))
  startY = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height))
  draft.value = { id: 0, page, x: startX, y: startY, w: 0, h: 0, selected: true }
  window.addEventListener('pointermove', onDrawMove)
  window.addEventListener('pointerup', onDrawUp)
}

function onDrawMove(event: PointerEvent): void {
  if (!draft.value || !drawEl) return
  const rect = drawEl.getBoundingClientRect()
  const nx = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width))
  const ny = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height))
  draft.value.x = Math.min(startX, nx)
  draft.value.y = Math.min(startY, ny)
  draft.value.w = Math.abs(nx - startX)
  draft.value.h = Math.abs(ny - startY)
}

function onDrawUp(): void {
  window.removeEventListener('pointermove', onDrawMove)
  window.removeEventListener('pointerup', onDrawUp)
  const current = draft.value
  draft.value = null
  drawEl = null
  if (!current) return
  if (current.w < 0.02 || current.h < 0.02) return
  seq += 1
  boxes.value.push({ ...current, id: seq, selected: true })
}

type EditMode = 'move' | 'nw' | 'ne' | 'sw' | 'se'

let editMode: EditMode | null = null
let editBox: Box | null = null
let editEl: HTMLElement | null = null
let editStartX = 0
let editStartY = 0
let editOrig = { x: 0, y: 0, w: 0, h: 0 }
let editMoved = false

const MIN_SIZE = 0.015

function clampRange(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v))
}

function startEdit(box: Box, mode: EditMode, event: PointerEvent): void {
  if (busy.value || event.button !== 0) return
  event.preventDefault()
  const pageEl = (event.currentTarget as HTMLElement).closest('.page') as HTMLElement | null
  if (!pageEl) return
  const rect = pageEl.getBoundingClientRect()
  editMode = mode
  editBox = box
  editEl = pageEl
  editStartX = (event.clientX - rect.left) / rect.width
  editStartY = (event.clientY - rect.top) / rect.height
  editOrig = { x: box.x, y: box.y, w: box.w, h: box.h }
  editMoved = false
  window.addEventListener('pointermove', onEditMove)
  window.addEventListener('pointerup', onEditUp)
}

function onEditMove(event: PointerEvent): void {
  if (!editMode || !editBox || !editEl) return
  const rect = editEl.getBoundingClientRect()
  const nx = (event.clientX - rect.left) / rect.width
  const ny = (event.clientY - rect.top) / rect.height
  const dx = nx - editStartX
  const dy = ny - editStartY
  if (Math.abs(dx) > 0.0015 || Math.abs(dy) > 0.0015) editMoved = true

  if (editMode === 'move') {
    editBox.x = clampRange(editOrig.x + dx, 0, 1 - editBox.w)
    editBox.y = clampRange(editOrig.y + dy, 0, 1 - editBox.h)
    return
  }

  const right = editOrig.x + editOrig.w
  const bottom = editOrig.y + editOrig.h

  if (editMode === 'nw' || editMode === 'sw') {
    const x = clampRange(editOrig.x + dx, 0, right - MIN_SIZE)
    editBox.x = x
    editBox.w = right - x
  } else {
    const w = clampRange(editOrig.w + dx, MIN_SIZE, 1 - editOrig.x)
    editBox.w = w
  }

  if (editMode === 'nw' || editMode === 'ne') {
    const y = clampRange(editOrig.y + dy, 0, bottom - MIN_SIZE)
    editBox.y = y
    editBox.h = bottom - y
  } else {
    const h = clampRange(editOrig.h + dy, MIN_SIZE, 1 - editOrig.y)
    editBox.h = h
  }
}

function onEditUp(): void {
  window.removeEventListener('pointermove', onEditMove)
  window.removeEventListener('pointerup', onEditUp)
  const target = editBox
  const moved = editMoved
  editMode = null
  editBox = null
  editEl = null
  if (target && !moved) toggle(target)
}

async function exportWord(directPath?: string): Promise<void> {
  const targets = selectedBoxes.value
  if (!targets.length || !doc.value) return
  exporting.value = true
  message.value = `准备导出 ${targets.length} 张截图…`
  try {
    const ordered = [...targets].sort((a, b) => a.page - b.page || a.id - b.id)
    const cache = new Map<number, HTMLCanvasElement>()
    const sizeCache = new Map<number, { w: number; h: number }>()
    const CM_PER_PT = 2.54 / 72
    const images: { data: Uint8Array; width: number; height: number; widthCm: number; heightCm: number }[] = []
    for (let i = 0; i < ordered.length; i += 1) {
      const box = ordered[i]
      message.value = `正在生成截图 ${i + 1}/${ordered.length}…`
      await tick()
      let pageCanvas = cache.get(box.page)
      let pageSize = sizeCache.get(box.page)
      if (!pageCanvas || !pageSize) {
        pageSize = await pageSizePt(doc.value, box.page)
        sizeCache.set(box.page, pageSize)
        pageCanvas = await renderPage(doc.value, box.page, 2400)
        cache.set(box.page, pageCanvas)
      }
      const cropped = cropCanvas(pageCanvas, box)
      images.push({
        data: canvasToBytes(cropped),
        width: cropped.width,
        height: cropped.height,
        widthCm: box.w * pageSize.w * CM_PER_PT,
        heightCm: box.h * pageSize.h * CM_PER_PT
      })
    }
    message.value = '正在打包 Word…'
    await tick()
    const buffer = await buildWord(images, { onePerPage: onePerPage.value })
    const saved = directPath
      ? await writeDirect(directPath, buffer)
      : await saveBinaryFile(`${pdfName.value.replace(/\.pdf$/i, '')}-截图.docx`, buffer)
    message.value = saved ? `已导出：${images.length} 张图片 → Word` : '已取消保存'
    console.log('[export] done', { images: images.length, bytes: buffer.byteLength })
  } catch (error) {
    console.log('[export] failed', String((error as Error).message))
    message.value = `导出失败：${(error as Error).message}`
  } finally {
    exporting.value = false
    setTimeout(() => {
      if (!exporting.value) message.value = message.value.startsWith('已导出') ? message.value : ''
    }, 4000)
  }
}

async function writeDirect(path: string, buffer: ArrayBuffer): Promise<boolean> {
  await invoke('write_file_at', { path, dataBase64: toBase64(buffer) })
  return true
}

onMounted(async () => {
  window.addEventListener('keydown', (event: KeyboardEvent) => {
    if (event.ctrlKey && event.key.toLowerCase() === 'e') {
      event.preventDefault()
      void exportWord()
    }
  })
  if (!isTauri) return
  try {
    const args = await invoke<string[]>('startup_args')
    benchOn = args.includes('--bench')
    const flag = args.indexOf('--autotest')
    if (flag > 0 && args[flag - 1] && args[flag + 1]) {
      const pdf = args[flag - 1]
      const out = args[flag + 1]
      await loadFromPath(pdf)
      const upto = Math.min(3, pageCount.value)
      boxes.value = Array.from({ length: upto }, (_, i) => ({
        id: i + 1,
        page: i + 1,
        x: 0.06,
        y: 0.04,
        w: 0.4,
        h: 0.28,
        selected: true
      }))
      await exportWord(out)
      console.log('[autotest] finished ->', out)
      return
    }
    const path = await invoke<string | null>('startup_file')
    if (path) await loadFromPath(path)
  } catch (e) {
    console.log('[startup] failed', String((e as Error).message))
  }
})
</script>
