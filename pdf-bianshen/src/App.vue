<template>
  <div class="app" @dragover.prevent="dragging = true" @dragleave.prevent="dragging = false" @drop.prevent="onDrop">
    <header class="bar">
      <div class="brand">
        <img class="logo" :src="logo" alt="PDF变身" />
        <div class="titles">
          <b>PDF变身</b>
          <span class="sub">框选区域 → 选文字 / 公式 / 图片 → 按框选顺序导出 Word</span>
        </div>
      </div>
      <div class="actions">
        <span class="file">{{ pdfName || '未打开文件' }}<em v-if="pageCount"> · {{ pageCount }} 页</em></span>
        <span v-if="pageCount && !allLoaded" class="loadpill">加载中 {{ loadedNo }}/{{ totalNo }}</span>
        <span v-else-if="pageCount" class="loadpill done">已就绪</span>
        <button class="ghost" @click="pickFile">打开 PDF</button>
        <button class="primary" :disabled="!boxes.length || exporting" @click="exportWord()">
          {{ exporting ? '正在导出…' : `导出 Word（${boxes.length}）` }}
        </button>
      </div>
    </header>

    <div v-if="message" class="toast">{{ message }}</div>
    <div v-if="dragging" class="dropmask"><span>松手即可打开这个 PDF</span></div>

    <main class="body">
      <section ref="viewerEl" class="viewer">
        <div v-if="!pageCount && !busy" class="empty">
          <div class="empty-card">
            <h3>把 PDF 变成可编辑的 Word</h3>
            <p>打开一个 PDF，然后在页面上按住鼠标拖动，框出想要的部分。</p>
            <p class="dim">框完立刻选“文字”或“图片”：文字会识别成可编辑内容，图片保留原始画面。</p>
            <p class="dim">导出的顺序＝框选的先后顺序，想调整就按列表里的数字来排。</p>
            <button class="primary" @click="pickFile">选择 PDF 文件</button>
          </div>
        </div>
        <div v-if="busy" class="empty"><p>正在解析 PDF，请稍候…</p></div>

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
            :data-box="box.id"
            class="box"
            :class="[box.type, { active: box.id === activeId, pending: box.type === 'pending' }]"
            :style="rectStyle(box)"
            @pointerdown.stop="startEdit(box, 'move', $event)"
            @click.stop="activeId = box.id"
          >
            <span class="num">{{ indexOf(box) + 1 }}</span>
            <span class="kind" @pointerdown.stop @click.stop="toggleType(box)">
              {{ box.type === 'image' ? '图' : box.type === 'text' ? '文' : box.type === 'formula' ? '式' : '?' }}
            </span>
            <span v-if="box.status === 'working'" class="spin"></span>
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
          <div>
            <b>框选清单</b>
            <span class="counts">{{ textCount }} 段文字 · {{ formulaCount }} 个公式 · {{ imageCount }} 张图片</span>
          </div>
          <button class="mini danger" :disabled="!boxes.length" @click="clearBoxes">清空</button>
        </div>

        <div class="list">
          <div
            v-for="(box, i) in boxes"
            :key="box.id"
            class="row"
            :class="{ active: box.id === activeId, pending: box.type === 'pending' }"
            @click="focusBox(box)"
          >
            <span class="idx">{{ i + 1 }}</span>
            <div class="row-main">
              <div class="row-top">
                <span class="pill" :class="box.type">{{ typeLabel(box.type) }}</span>
                <span class="meta">第 {{ box.page }} 页</span>
                <span v-if="box.type === 'text' && box.status === 'done'" class="src">{{ box.source === 'layer' ? '文字层' : 'OCR 识别' }}</span>
                <span v-if="box.type === 'formula' && box.status === 'done'" class="src">公式识别</span>
                <span v-if="box.type !== 'image' && box.status === 'working'" class="src working">识别中…</span>
                <span v-if="box.type !== 'image' && box.status === 'empty'" class="src warn">没认出内容</span>
                <span v-if="box.type !== 'image' && box.status === 'error'" class="src warn">识别失败</span>
              </div>
              <p class="preview">
                {{ box.type === 'image' ? '保留原图，按 PDF 原始尺寸插入' : box.type === 'text' ? (box.text || box.error || '等待识别…') : box.type === 'formula' ? (box.latex || box.error || '等待识别…') : '请选择“文字”“图片”或“公式”' }}
              </p>
            </div>
            <div class="row-acts">
              <button v-if="box.type !== 'image' && box.type !== 'pending'" class="mini" title="编辑识别结果" @click.stop="openEdit(box)">改</button>
              <button class="mini danger" title="删除这个框" @click.stop="removeBox(box)">删</button>
            </div>
          </div>
          <div v-if="!boxes.length" class="hint">还没有框选。在左侧页面上按住鼠标拖出一个方框试试。</div>
        </div>

        <div class="opts">
          <div class="opt-line">
            <span class="opt-label">导出顺序</span>
            <div class="seg">
              <button :class="{ on: sortMode === 'order' }" @click="sortMode = 'order'">框选顺序</button>
              <button :class="{ on: sortMode === 'page' }" @click="sortMode = 'page'">页码顺序</button>
            </div>
          </div>
          <div class="opt-line">
            <span class="opt-label">识别引擎</span>
            <span class="engine-pill">PaddleOCR 中英混排（内置）</span>
          </div>
          <div class="opt-line">
            <span class="opt-label">正文字号</span>
            <select v-model.number="fontSize">
              <option :value="10.5">五号 10.5</option>
              <option :value="12">小四 12</option>
              <option :value="14">四号 14</option>
              <option :value="16">三号 16</option>
            </select>
          </div>
          <label class="check"><input v-model="firstLineIndent" type="checkbox" /><span>正文首行缩进 2 字符</span></label>
          <label class="check"><input v-model="onePerPage" type="checkbox" /><span>每张图片单独一页</span></label>
          <p class="tip">文字按识别结果排成段落，公式转成 Word 原生公式，图片按 PDF 原始尺寸插入；顺序默认与你框选的先后一致。</p>
          <button class="primary wide" :disabled="!boxes.length || exporting" @click="exportWord()">
            {{ exporting ? '正在生成 Word…' : `导出 Word（${boxes.length} 项）` }}
          </button>
        </div>
      </aside>
    </main>

    <div v-if="chooser" class="chooser" :style="{ left: chooser.x + 'px', top: chooser.y + 'px' }">
      <p class="chooser-title">这个框里是什么？</p>
      <div class="chooser-acts">
        <button class="choose text" @click="applyType('text')"><b>文字</b><em>识别成可编辑文字</em></button>
        <button class="choose formula" @click="applyType('formula')"><b>公式</b><em>公式符号 → Word 公式</em></button>
        <button class="choose image" @click="applyType('image')"><b>图片</b><em>原样保留画面</em></button>
      </div>
      <button class="chooser-cancel" @click="cancelChooser">取消（Esc）</button>
    </div>

    <div v-if="editing" class="mask" @click.self="closeEdit">
      <div class="dialog">
        <h4>{{ editing.type === 'formula' ? '编辑公式（LaTeX）' : '编辑识别结果' }} · 第 {{ editing.page }} 页</h4>
        <textarea v-model="editText" spellcheck="false" :placeholder="editing.type === 'formula' ? '例如 T=2\\pi\\sqrt{l/g}' : ''"></textarea>
        <p v-if="editing.type === 'formula'" class="dialog-tip">导出时按 LaTeX 转成 Word 原生公式，可直接在 Word 里双击修改。</p>
        <div class="dialog-foot">
          <button class="ghost" @click="reRecognize(editing)">重新识别</button>
          <div class="spacer"></div>
          <button class="ghost" @click="closeEdit">取消</button>
          <button class="primary" @click="saveEdit">保存</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref, shallowRef } from 'vue'
import { invoke } from '@tauri-apps/api/core'
import { open } from '@tauri-apps/plugin-dialog'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import logo from './assets/logo.png'
import { extractTextInRegion, openPdf, pageSizePt, renderPage } from './utils/pdf'
import { canvasToBytes, cropCanvas, type Region } from './utils/crop'
import { buildWord, type WordBlock } from './utils/word'
import { recognizeFormula } from './utils/formula'
import { latexToOmml } from './utils/math'
import { ocrCanvas, warmUpOcr } from './utils/ocr'
import { tidyRecognized } from './utils/text'
import { isTauri, logLine, readPdfBytes, saveBinaryFile } from './utils/bridge'

type BoxType = 'pending' | 'text' | 'image' | 'formula'
type BoxStatus = 'idle' | 'working' | 'done' | 'empty' | 'error'

interface Box extends Region {
  id: number
  page: number
  type: BoxType
  status: BoxStatus
  text: string
  latex: string
  source: 'layer' | 'ocr' | 'formula' | ''
  error?: string
}

interface PageView {
  no: number
  url: string
  w: number
  h: number
}

const DISPLAY_WIDTH = 900
const OCR_DPI = 200
const FORMULA_RENDER_WIDTH = 1600
const EXPORT_DPI = 300

const doc = shallowRef<PDFDocumentProxy | null>(null)
const pdfName = ref('')
const pages = ref<PageView[]>([])
const boxes = ref<Box[]>([])
const draft = ref<Box | null>(null)
const busy = ref(false)
const exporting = ref(false)
const dragging = ref(false)
const message = ref('')
const activeId = ref(0)
const sortMode = ref<'order' | 'page'>('order')
const fontSize = ref(12)
const firstLineIndent = ref(true)
const onePerPage = ref(false)
const chooser = ref<{ boxId: number; x: number; y: number } | null>(null)
const editing = ref<Box | null>(null)
const editText = ref('')
let seq = 0

const pageCount = computed(() => pages.value.length)
const textCount = computed(() => boxes.value.filter((b) => b.type === 'text').length)
const imageCount = computed(() => boxes.value.filter((b) => b.type === 'image').length)
const formulaCount = computed(() => boxes.value.filter((b) => b.type === 'formula').length)

function typeLabel(type: BoxType): string {
  if (type === 'image') return '图片'
  if (type === 'text') return '文字'
  if (type === 'formula') return '公式'
  return '待选择'
}

const viewerEl = ref<HTMLElement | null>(null)
let observer: IntersectionObserver | null = null
const inFlight = new Set<number>()
const loadingNo = ref(0)
const loadedNo = ref(0)
const totalNo = ref(0)
const allLoaded = ref(false)
let prefetchToken = 0

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

async function ensurePage(no: number): Promise<void> {
  if (!doc.value) return
  const page = pages.value.find((p) => p.no === no)
  if (!page || page.url || inFlight.has(no)) return
  inFlight.add(no)
  try {
    const canvas = await renderPage(doc.value, no, DISPLAY_WIDTH, 'display')
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.82))
    const url = blob ? URL.createObjectURL(blob) : canvas.toDataURL('image/jpeg', 0.82)
    const target = pages.value.find((p) => p.no === no)
    if (target) {
      if (target.url.startsWith('blob:')) URL.revokeObjectURL(target.url)
      target.url = url
      target.w = canvas.width
      target.h = canvas.height
      loadedNo.value += 1
    }
    canvas.width = 0
    canvas.height = 0
  } catch {
    // 单页失败不影响其它页
  } finally {
    inFlight.delete(no)
  }
}

async function prefetchAll(): Promise<void> {
  const token = ++prefetchToken
  for (let i = 1; i <= pages.value.length; i += 1) {
    if (token !== prefetchToken) return
    const page = pages.value.find((p) => p.no === i)
    if (page?.url) continue
    loadingNo.value = i
    await ensurePage(i)
    await tick()
  }
  if (token === prefetchToken) {
    allLoaded.value = true
    loadingNo.value = 0
  }
}

function attachObserver(): void {
  observer?.disconnect()
  if (typeof IntersectionObserver === 'undefined') return
  observer = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        const no = Number((entry.target as HTMLElement).dataset.no)
        if (no && entry.isIntersecting) void ensurePage(no)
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
function removeBox(box: Box): void {
  boxes.value = boxes.value.filter((b) => b.id !== box.id)
  if (activeId.value === box.id) activeId.value = 0
  if (chooser.value?.boxId === box.id) chooser.value = null
}
function clearBoxes(): void {
  boxes.value = []
  chooser.value = null
  activeId.value = 0
}
function focusBox(box: Box): void {
  activeId.value = box.id
  const el = document.querySelector(`[data-box="${box.id}"]`) as HTMLElement | null
  el?.scrollIntoView({ block: 'center', behavior: 'smooth' })
}

/* ---------------- 打开文件 ---------------- */

async function loadBytes(bytes: ArrayBuffer, name: string): Promise<void> {
  busy.value = true
  message.value = '正在解析 PDF…'
  try {
    const parsed = await openPdf(bytes)
    doc.value = parsed
    pdfName.value = name
    pages.value = []
    boxes.value = []
    prefetchToken += 1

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
      // 拿不到尺寸就按 A4 占位
    }

    const placeholderH = Math.max(1, Math.round(DISPLAY_WIDTH * ratio))
    const list: PageView[] = []
    for (let i = 1; i <= parsed.numPages; i += 1) {
      list.push({ no: i, url: '', w: DISPLAY_WIDTH, h: placeholderH })
    }
    pages.value = list
    totalNo.value = parsed.numPages
    loadedNo.value = 0
    allLoaded.value = false
    message.value = `共 ${parsed.numPages} 页，正在加载页面…`
    await nextTick()
    attachObserver()
    void ensurePage(1)
    for (let i = 2; i <= Math.min(3, parsed.numPages); i += 1) void ensurePage(i)
    void prefetchAll()
    warmUpOcr()
  } catch (error) {
    message.value = `打开失败：${(error as Error).message}`
  } finally {
    busy.value = false
    setTimeout(() => {
      if (message.value.startsWith('共')) message.value = ''
    }, 2500)
  }
}

async function loadFromPath(path: string): Promise<void> {
  const bytes = await readPdfBytes(path)
  await loadBytes(bytes, path.split(/[\\/]/).pop() || 'document.pdf')
}

async function pickFile(): Promise<void> {
  if (!isTauri) return
  const picked = await open({ multiple: false, filters: [{ name: 'PDF', extensions: ['pdf'] }] })
  if (!picked) return
  await loadFromPath(picked as string)
}

async function onDrop(event: DragEvent): Promise<void> {
  dragging.value = false
  const file = event.dataTransfer?.files?.[0]
  if (!file) return
  if (!/\.pdf$/i.test(file.name)) {
    message.value = '只支持 PDF 文件'
    return
  }
  await loadBytes(await file.arrayBuffer(), file.name)
}

/* ---------------- 画框 ---------------- */

let drawEl: HTMLElement | null = null
let startX = 0
let startY = 0

function startDraw(page: number, event: PointerEvent): void {
  if (!doc.value || busy.value || event.button !== 0) return
  if (chooser.value) cancelChooser()
  const el = event.currentTarget as HTMLElement
  const rect = el.getBoundingClientRect()
  drawEl = el
  startX = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width))
  startY = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height))
  draft.value = { id: 0, page, x: startX, y: startY, w: 0, h: 0, type: 'pending', status: 'idle', text: '', latex: '', source: '' }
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

function onDrawUp(event: PointerEvent): void {
  window.removeEventListener('pointermove', onDrawMove)
  window.removeEventListener('pointerup', onDrawUp)
  const current = draft.value
  draft.value = null
  drawEl = null
  if (!current) return
  if (current.w < 0.015 || current.h < 0.01) return
  seq += 1
  const box: Box = { ...current, id: seq, type: 'pending', status: 'idle', text: '', latex: '', source: '' }
  boxes.value.push(box)
  activeId.value = box.id
  const x = Math.min(window.innerWidth - 300, Math.max(16, event.clientX - 40))
  const y = Math.min(window.innerHeight - 190, Math.max(70, event.clientY + 14))
  chooser.value = { boxId: box.id, x, y }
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
  activeId.value = box.id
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
    editBox.w = clampRange(editOrig.w + dx, MIN_SIZE, 1 - editOrig.x)
  }

  if (editMode === 'nw' || editMode === 'ne') {
    const y = clampRange(editOrig.y + dy, 0, bottom - MIN_SIZE)
    editBox.y = y
    editBox.h = bottom - y
  } else {
    editBox.h = clampRange(editOrig.h + dy, MIN_SIZE, 1 - editOrig.y)
  }
}

function onEditUp(): void {
  window.removeEventListener('pointermove', onEditMove)
  window.removeEventListener('pointerup', onEditUp)
  const target = editBox
  const moved = editMoved
  const mode = editMode
  editMode = null
  editBox = null
  editEl = null
  if (!target || moved) return
  // 只是点了一下：文字框直接打开编辑，图片框不动
  if (mode === 'move' && target.type === 'text' && target.status === 'done') openEdit(target)
}

/* ---------------- 文字 / 图片 ---------------- */

function toggleType(box: Box): void {
  if (box.type === 'pending') return
  if (box.type === 'text') {
    box.type = 'image'
    box.status = 'idle'
    box.text = ''
    box.latex = ''
    box.source = ''
  } else if (box.type === 'image') {
    box.type = 'formula'
    box.status = 'idle'
    box.latex = ''
    box.source = ''
    enqueueRecognize(box)
  } else {
    box.type = 'text'
    box.latex = ''
    enqueueRecognize(box)
  }
}

function applyType(type: 'text' | 'image' | 'formula'): void {
  const id = chooser.value?.boxId
  chooser.value = null
  if (!id) return
  const box = boxes.value.find((b) => b.id === id)
  if (!box) return
  box.type = type
  box.status = 'idle'
  if (type !== 'image') enqueueRecognize(box)
}

function cancelChooser(): void {
  const id = chooser.value?.boxId
  chooser.value = null
  if (!id) return
  const box = boxes.value.find((b) => b.id === id)
  if (box && box.type === 'pending') removeBox(box)
}

const recognizeQueue: Box[] = []
let recognizeRunning = false

function enqueueRecognize(box: Box): void {
  recognizeQueue.push(box)
  void runRecognizeQueue()
}

async function runRecognizeQueue(): Promise<void> {
  if (recognizeRunning) return
  recognizeRunning = true
  while (recognizeQueue.length) {
    const box = recognizeQueue.shift()!
    if (!boxes.value.includes(box)) continue
    if (box.type === 'text') await recognize(box)
    else if (box.type === 'formula') await recognizeBoxFormula(box)
  }
  recognizeRunning = false
}

/** 文字框：优先取 PDF 文字层，扫描件自动转 OCR */
async function recognize(box: Box): Promise<void> {
  if (!doc.value) return
  box.status = 'working'
  box.error = ''
  try {
    const layerText = await extractTextInRegion(doc.value, box.page, box)
    const cleaned = tidyRecognized(layerText)
    if (cleaned.length >= 1) {
      box.text = cleaned
      box.source = 'layer'
      box.status = 'done'
      return
    }
    const ocrSize = await pageSizePt(doc.value, box.page)
    const canvas = await renderPage(doc.value, box.page, (ocrSize.w / 72) * OCR_DPI)
    const cropped = cropCanvas(canvas, box)
    canvas.width = 0
    canvas.height = 0
    const prepared = prepareForOcr(cropped)
    const text = await ocrCanvas(prepared)
    prepared.width = 0
    prepared.height = 0
    cropped.width = 0
    cropped.height = 0
    box.text = text
    box.source = 'ocr'
    box.status = text ? 'done' : 'empty'
  } catch (error) {
    box.status = 'error'
    box.error = (error as Error).message
    logLine('recognize', `box ${box.id}: ${box.error}`)
    message.value = `识别失败：${box.error}`
    setTimeout(() => {
      if (message.value.startsWith('识别失败')) message.value = ''
    }, 4000)
  }
}

/** 公式框：渲染裁剪后送内置公式识别模型，得到 LaTeX */
async function recognizeBoxFormula(box: Box): Promise<void> {
  if (!doc.value) return
  box.status = 'working'
  box.error = ''
  try {
    message.value = '正在识别公式…（首次会加载引擎，约几秒）'
    await tick()
    const canvas = await renderPage(doc.value, box.page, FORMULA_RENDER_WIDTH)
    const cropped = cropCanvas(canvas, box)
    canvas.width = 0
    canvas.height = 0
    const latex = await recognizeFormula(cropped)
    cropped.width = 0
    cropped.height = 0
    box.latex = latex
    box.source = 'formula'
    box.status = latex ? 'done' : 'empty'
  } catch (error) {
    box.status = 'error'
    box.error = (error as Error).message
    logLine('formula.fail', `box ${box.id}: ${box.error}`)
    message.value = `公式识别失败：${box.error}`
    setTimeout(() => {
      if (message.value.startsWith('公式识别失败')) message.value = ''
    }, 4000)
  } finally {
    if (message.value.startsWith('正在识别公式')) message.value = ''
  }
}

/** 送 OCR 前：小图放大到 1600px 宽，并在四周留白，避免笔画贴边被切掉 */
function prepareForOcr(canvas: HTMLCanvasElement): HTMLCanvasElement {
  if (!canvas.width || !canvas.height) return canvas
  const scale = canvas.width < 1100 ? Math.min(3, 1600 / canvas.width) : 1
  const pad = Math.round(16 * scale)
  const out = document.createElement('canvas')
  out.width = Math.round(canvas.width * scale) + pad * 2
  out.height = Math.round(canvas.height * scale) + pad * 2
  const ctx = out.getContext('2d')!
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, out.width, out.height)
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(canvas, pad, pad, out.width - pad * 2, out.height - pad * 2)
  return out
}

function openEdit(box: Box): void {
  editing.value = box
  editText.value = box.type === 'formula' ? box.latex : box.text
  activeId.value = box.id
}

function closeEdit(): void {
  editing.value = null
  editText.value = ''
}

function saveEdit(): void {
  const box = editing.value
  if (!box) return
  if (box.type === 'formula') {
    box.latex = editText.value.trim()
    box.status = box.latex ? 'done' : 'empty'
  } else {
    box.text = editText.value
    box.status = box.text.trim() ? 'done' : 'empty'
  }
  closeEdit()
}

async function reRecognize(box: Box): Promise<void> {
  closeEdit()
  if (box.type === 'formula') {
    box.latex = ''
    await recognizeBoxFormula(box)
    if (box.latex) openEdit(box)
    return
  }
  box.text = ''
  await recognize(box)
  if (box.text) openEdit(box)
}

/* ---------------- 导出 Word ---------------- */

function orderedBoxes(): Box[] {
  const list = [...boxes.value]
  if (sortMode.value === 'page') list.sort((a, b) => a.page - b.page || a.id - b.id)
  else list.sort((a, b) => a.id - b.id)
  return list
}

async function exportWord(directPath?: string): Promise<void> {
  if (!doc.value || !boxes.value.length) return
  exporting.value = true
  const targets = orderedBoxes()
  logLine('export.start', targets.map((b) => `${b.id}:${b.type}:${b.status}:${(b.text || '').length}`).join(' | '))
  try {
    const pendingText = targets.filter((b) => (b.type === 'text' || b.type === 'formula') && b.status !== 'done')
    for (const box of pendingText) {
      message.value = '先把还没识别的项目补齐…'
      if (box.type === 'formula') await recognizeBoxFormula(box)
      else await recognize(box)
    }

    const CM_PER_PT = 2.54 / 72
    const perPage = new Map<number, number>()
    targets.forEach((box) => perPage.set(box.page, (perPage.get(box.page) ?? 0) + 1))

    const pageCanvas = new Map<number, HTMLCanvasElement>()
    const pageSizes = new Map<number, { w: number; h: number }>()
    const blocks: WordBlock[] = []

    for (let i = 0; i < targets.length; i += 1) {
      const box = targets[i]
      message.value = `正在处理第 ${i + 1}/${targets.length} 项…`
      await tick()
      if (box.type === 'text') {
        if (box.text.trim()) blocks.push({ kind: 'text', text: box.text.trim() })
      } else if (box.type === 'formula') {
        const latex = box.latex.trim()
        if (latex) {
          const omml = latexToOmml(latex)
          if (omml) blocks.push({ kind: 'formula', omml })
          else blocks.push({ kind: 'text', text: latex })
        }
      } else if (box.type === 'image') {
        let canvas = pageCanvas.get(box.page)
        let size = pageSizes.get(box.page)
        if (!canvas || !size) {
          size = await pageSizePt(doc.value, box.page)
          pageSizes.set(box.page, size)
          canvas = await renderPage(doc.value, box.page, (size.w / 72) * EXPORT_DPI)
          pageCanvas.set(box.page, canvas)
        }
        const cropped = cropCanvas(canvas, box)
        blocks.push({
          kind: 'image',
          data: canvasToBytes(cropped),
          width: cropped.width,
          height: cropped.height,
          widthCm: box.w * size.w * CM_PER_PT,
          heightCm: box.h * size.h * CM_PER_PT
        })
        cropped.width = 0
        cropped.height = 0
      }
      const left = (perPage.get(box.page) ?? 1) - 1
      perPage.set(box.page, left)
      if (left <= 0) {
        const cached = pageCanvas.get(box.page)
        if (cached) {
          cached.width = 0
          cached.height = 0
          pageCanvas.delete(box.page)
        }
      }
    }

    if (!blocks.length) {
      message.value = '没有可导出的内容：请先框选并选择文字或图片'
      return
    }

    message.value = '正在生成 Word 文档…'
    await tick()
    const buffer = await buildWord(blocks, {
      fontSizePt: fontSize.value,
      firstLineIndent: firstLineIndent.value,
      onePerPage: onePerPage.value
    })
    const name = `${pdfName.value.replace(/\.pdf$/i, '') || 'PDF变身'}.docx`
    const saved = directPath ? await writeDirect(directPath, buffer) : await saveBinaryFile(name, buffer)
    message.value = saved ? `已导出 ${blocks.length} 项到 Word` : '已取消保存'
  } catch (error) {
    message.value = `导出失败：${(error as Error).message}`
  } finally {
    exporting.value = false
    setTimeout(() => {
      if (!exporting.value && (message.value.startsWith('已导出') || message.value.startsWith('没有可导出'))) {
        message.value = ''
      }
    }, 4000)
  }
}

async function writeDirect(path: string, buffer: ArrayBuffer): Promise<boolean> {
  await invoke('write_file_at', { path, dataBase64: toBase64Lite(buffer) })
  return true
}

function toBase64Lite(buffer: ArrayBuffer): string {
  const view = new Uint8Array(buffer)
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < view.length; i += chunk) {
    binary += String.fromCharCode.apply(null, Array.from(view.subarray(i, i + chunk)) as unknown as number[])
  }
  return btoa(binary)
}

/* ---------------- 启动 ---------------- */

onMounted(async () => {
  if (isTauri) {
    try {
      const { getCurrentWindow, LogicalSize } = await import('@tauri-apps/api/window')
      const win = getCurrentWindow()
      const w = Math.min(1260, Math.max(1000, Math.floor(window.screen.availWidth - 96)))
      const h = Math.min(820, Math.max(620, Math.floor(window.screen.availHeight - 80)))
      await win.setSize(new LogicalSize(w, h))
      await win.center()
    } catch (e) {
      console.log('[window] fit failed', String((e as Error).message))
    }
  }

  window.addEventListener('keydown', (event: KeyboardEvent) => {
    const key = event.key.toLowerCase()
    if (event.ctrlKey && key === 'e') {
      event.preventDefault()
      void exportWord()
      return
    }
    if (chooser.value) {
      if (key === 't') {
        event.preventDefault()
        applyType('text')
      } else if (key === 'f') {
        event.preventDefault()
        applyType('formula')
      } else if (key === 'i') {
        event.preventDefault()
        applyType('image')
      } else if (event.key === 'Escape') {
        event.preventDefault()
        cancelChooser()
      }
      return
    }
    if (event.key === 'Delete' && activeId.value) {
      const box = boxes.value.find((b) => b.id === activeId.value)
      if (box) removeBox(box)
    }
  })

  if (!isTauri) return
  try {
    const args = await invoke<string[]>('startup_args')
    const flag = args.indexOf('--autotest')
    if (flag > 0 && args[flag - 1] && args[flag + 1]) {
      const pdf = args[flag - 1]
      const out = args[flag + 1]
      await loadFromPath(pdf)
      boxes.value = [
        { id: 1, page: 1, x: 0.07, y: 0.06, w: 0.86, h: 0.12, type: 'text', status: 'idle', text: '', latex: '', source: '' },
        { id: 2, page: 1, x: 0.07, y: 0.2, w: 0.86, h: 0.2, type: 'text', status: 'idle', text: '', latex: '', source: '' },
        { id: 3, page: 1, x: 0.07, y: 0.45, w: 0.4, h: 0.25, type: 'image', status: 'idle', text: '', latex: '', source: '' }
      ]
      await exportWord(out)
      return
    }

    // 公式链路自测：框住第一行公式，识别 → 转 Word 公式 → 导出
    const fflag = args.indexOf('--formulatest')
    if (fflag > 0 && args[fflag - 1] && args[fflag + 1]) {
      const pdf = args[fflag - 1]
      const out = args[fflag + 1]
      await loadFromPath(pdf)
      const box: Box = {
        id: 1,
        page: 1,
        x: 0.08,
        y: 0.12,
        w: 0.6,
        h: 0.08,
        type: 'formula',
        status: 'idle',
        text: '',
        latex: '',
        source: ''
      }
      boxes.value = [box]
      await recognizeBoxFormula(box)
      logLine('formula.autotest', `latex=${box.latex} status=${box.status}`)
      await exportWord(out)
      return
    }
    const path = await invoke<string | null>('startup_file')
    if (path) await loadFromPath(path)
  } catch (e) {
    console.log('[startup] failed', String((e as Error).message))
  }
})
</script>
