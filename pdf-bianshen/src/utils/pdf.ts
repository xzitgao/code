import * as pdfjsLib from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import type { Region } from './crop'

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl

export async function openPdf(bytes: ArrayBuffer): Promise<PDFDocumentProxy> {
  return pdfjsLib.getDocument({
    data: new Uint8Array(bytes),
    isEvalSupported: false,
    disableAutoFetch: true,
    disableStream: true,
    verbosity: 0
  }).promise
}

export async function pageSizePt(doc: PDFDocumentProxy, pageNo: number): Promise<{ w: number; h: number }> {
  const page = await doc.getPage(pageNo)
  const viewport = page.getViewport({ scale: 1 })
  return { w: viewport.width, h: viewport.height }
}

/** 把某一页渲染到 canvas，宽度接近 targetWidth（最多放大到原图 5 倍） */
export async function renderPage(
  doc: PDFDocumentProxy,
  pageNo: number,
  targetWidth: number,
  intent: 'print' | 'display' = 'print'
): Promise<HTMLCanvasElement> {
  const page = await doc.getPage(pageNo)
  const base = page.getViewport({ scale: 1 })
  const scale = Math.min(5, targetWidth / base.width)
  const viewport = page.getViewport({ scale })
  const canvas = document.createElement('canvas')
  canvas.width = Math.floor(viewport.width)
  canvas.height = Math.floor(viewport.height)
  const ctx = canvas.getContext('2d', { alpha: false })!
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  await page.render({ canvasContext: ctx, viewport, intent }).promise
  try {
    page.cleanup()
  } catch {
    // cleanup 失败不影响结果
  }
  return canvas
}

interface TextItem {
  text: string
  x0: number
  x1: number
  y0: number
  y1: number
  size: number
}

/** 取某一页的可复制文字（文字层） */
async function pageTextItems(doc: PDFDocumentProxy, pageNo: number): Promise<TextItem[]> {
  const page = await doc.getPage(pageNo)
  const viewport = page.getViewport({ scale: 1 })
  const content = await page.getTextContent()
  const items: TextItem[] = []
  for (const raw of content.items) {
    const item = raw as { str?: string; transform?: number[]; width?: number; height?: number }
    if (!item.str || !item.transform || !item.str.trim()) continue
    const tr = pdfjsLib.Util.transform(viewport.transform, item.transform)
    const fontH = Math.hypot(tr[2], tr[3]) || 10
    // pdf.js 的 item.width 是以“字宽（em）”为单位的，item.height 是字号；
    // 真实宽度(pt) = item.width / item.height * 字号
    const emWidth = item.height ? (item.width ?? 0) / item.height : 0
    const width = Number.isFinite(emWidth) ? emWidth * fontH : 0
    const x0 = tr[4]
    const y1 = tr[5]
    items.push({
      text: item.str,
      x0,
      x1: x0 + Math.max(0, width),
      y0: y1 - fontH,
      y1,
      size: fontH
    })
  }
  page.cleanup()
  return items
}

function overlapRatio(item: TextItem, rx0: number, ry0: number, rx1: number, ry1: number): number {
  const ix = Math.max(0, Math.min(item.x1, rx1) - Math.max(item.x0, rx0))
  const iy = Math.max(0, Math.min(item.y1, ry1) - Math.max(item.y0, ry0))
  const area = Math.max(1, (item.x1 - item.x0) * (item.y1 - item.y0))
  return (ix * iy) / area
}

/**
 * 按横向比例截取文字块中落在 [rx0, rx1] 内的字符。
 * pdf.js 不提供逐字坐标，但对中文（等宽）和多数英文正文都足够准，
 * 目的是不要把框外的半行字带进结果。
 */
function sliceByX(item: TextItem, rx0: number, rx1: number): string {
  const chars = Array.from(item.text)
  if (!chars.length) return ''
  const w = item.x1 - item.x0
  if (w <= 0) return item.text
  const startRatio = Math.max(0, Math.min(1, (rx0 - item.x0) / w))
  const endRatio = Math.max(0, Math.min(1, (rx1 - item.x0) / w))
  const from = Math.max(0, Math.floor(startRatio * chars.length) - 0)
  const to = Math.min(chars.length, Math.ceil(endRatio * chars.length))
  if (to <= from) return ''
  return chars.slice(from, to).join('')
}

/**
 * 从框选区域提取文字层内容。
 * PDF 本身带文字（电子版）时用它，速度最快且 100% 准确；扫描件会返回空字符串。
 */
export async function extractTextInRegion(
  doc: PDFDocumentProxy,
  pageNo: number,
  region: Region
): Promise<string> {
  const page = await doc.getPage(pageNo)
  const viewport = page.getViewport({ scale: 1 })
  const items = await pageTextItems(doc, pageNo)
  if (!items.length) return ''

  const rx0 = region.x * viewport.width
  const ry0 = region.y * viewport.height
  const rx1 = (region.x + region.w) * viewport.width
  const ry1 = (region.y + region.h) * viewport.height

  const picked: TextItem[] = []
  for (const item of items) {
    const w = item.x1 - item.x0
    const h = item.y1 - item.y0
    if (w <= 0 || h <= 0) continue
    // 纵向：文字块要有过半高度落在框内，避免把上下相邻行带进来
    const vy = Math.max(0, Math.min(item.y1, ry1) - Math.max(item.y0, ry0))
    if (vy < h * 0.5) continue
    const ix = Math.max(0, Math.min(item.x1, rx1) - Math.max(item.x0, rx0))
    const cover = ix / w
    if (cover <= 0) continue
    if (cover >= 0.95) {
      picked.push(item)
      continue
    }
    // 文字块横跨框边界：pdf.js 常把一整行合并成一个块，整行照搬会把框外的字也带进来，
    // 这里按宽度比例切出落在框内的那几个字。
    if (cover < 0.08 || w < item.size * 0.6) continue
    const text = sliceByX(item, rx0, rx1)
    if (text.trim()) picked.push({ ...item, text })
  }
  if (!picked.length) return ''

  picked.sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0)

  const lines: { y: number; size: number; parts: TextItem[] }[] = []
  for (const item of picked) {
    const last = lines[lines.length - 1]
    const tol = Math.max(2.5, item.size * 0.6)
    if (last && Math.abs(item.y0 - last.y) <= tol) {
      last.parts.push(item)
      last.size = Math.max(last.size, item.size)
    } else {
      lines.push({ y: item.y0, size: item.size, parts: [item] })
    }
  }

  const texts = lines.map((line) => {
    line.parts.sort((a, b) => a.x0 - b.x0)
    let text = ''
    let prevEnd = Number.NEGATIVE_INFINITY
    let prevSize = line.size
    for (const part of line.parts) {
      const gap = part.x0 - prevEnd
      if (text && gap > prevSize * 0.35 && !/[\u4e00-\u9fff]$/.test(text) && !/^[\u4e00-\u9fff]/.test(part.text)) {
        text += ' '
      }
      text += part.text
      prevEnd = part.x1
      prevSize = part.size
    }
    return text
  })

  return texts.join('\n')
}
