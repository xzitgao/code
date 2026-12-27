import * as pdfjsLib from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import type { PDFDocumentProxy } from 'pdfjs-dist'

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl

export async function openPdf(bytes: ArrayBuffer): Promise<PDFDocumentProxy> {
  // 直接用视图交给 pdfjs（会转移给 worker），避免再复制一份上百 MB 的数据
  return pdfjsLib.getDocument({
    data: new Uint8Array(bytes),
    isEvalSupported: false,
    disableAutoFetch: true,
    disableStream: true,
    verbosity: 0
  }).promise
}

/** 取某页的原始尺寸（单位 pt，1pt = 1/72 英寸） */
export async function pageSizePt(doc: PDFDocumentProxy, pageNo: number): Promise<{ w: number; h: number }> {
  const page = await doc.getPage(pageNo)
  const viewport = page.getViewport({ scale: 1 })
  return { w: viewport.width, h: viewport.height }
}

/** 把某一页渲染到 canvas，宽度接近 targetWidth（不超过原图 4 倍） */
export async function renderPage(
  doc: PDFDocumentProxy,
  pageNo: number,
  targetWidth: number,
  intent: 'print' | 'display' = 'print'
): Promise<HTMLCanvasElement> {
  const page = await doc.getPage(pageNo)
  const base = page.getViewport({ scale: 1 })
  const scale = Math.min(4, targetWidth / base.width)
  const viewport = page.getViewport({ scale })
  const canvas = document.createElement('canvas')
  canvas.width = Math.floor(viewport.width)
  canvas.height = Math.floor(viewport.height)
  const ctx = canvas.getContext('2d', { alpha: false })!
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  await page.render({ canvasContext: ctx, viewport, intent }).promise
  // 渲染完就释放这一页的算子列表和图片缓存，几百页连续渲染也不会把内存顶上去
  try {
    page.cleanup()
  } catch {
    // cleanup 失败不影响结果
  }
  return canvas
}
