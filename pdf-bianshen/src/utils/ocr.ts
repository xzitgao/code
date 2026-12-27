/**
 * 内置文字识别：PaddleOCR（PP-OCRv4）ONNX 模型，纯前端推理。
 * 流程：检测模型定位每行文字（DB）→ 逐行裁切 → 识别模型 CTC 解码 → 文本。
 * 模型、字典与 onnxruntime wasm 都在 public/ 下随程序打包，完全离线。
 * 相比原来的 Tesseract，中文印刷体（试卷、教材、公文）准确率高得多，且能自动跳过插图、表格线。
 */
import * as ort from 'onnxruntime-web/wasm'
import { tidyRecognized } from './text'
import { logLine } from './bridge'

/** 检测模型的长边上限（越大越准、越慢；960 是 PP-OCR 的默认值） */
const DET_MAX_SIDE = 960
/** 识别模型要求的高度（PP-OCRv4 mobile 固定 48） */
const REC_HEIGHT = 48
/** 识别模型单行最大宽度，超长行会等比压到该宽度以内 */
const REC_MAX_WIDTH = 2000
const DET_THRESHOLD = 0.3
const DET_BOX_THRESHOLD = 0.5
const DET_UNCLIP = 1.5

export interface LineBox {
  x0: number
  y0: number
  x1: number
  y1: number
}

let det: ort.InferenceSession | null = null
let rec: ort.InferenceSession | null = null
let dict: string[] | null = null
let loading: Promise<void> | null = null
let queue: Promise<unknown> = Promise.resolve()

function asset(path: string): string {
  return new URL(path, document.baseURI).href
}

async function loadEngine(): Promise<void> {
  if (det && rec && dict) return
  if (loading) return loading
  const started = Date.now()
  loading = (async () => {
    ort.env.wasm.numThreads = 1
    ort.env.wasm.wasmPaths = asset('ort/')
    ort.env.logLevel = 'error'
    const [detSession, recSession, keys] = await Promise.all([
      ort.InferenceSession.create(asset('ocr/ppocr/det.onnx'), { executionProviders: ['wasm'] }),
      ort.InferenceSession.create(asset('ocr/ppocr/rec.onnx'), { executionProviders: ['wasm'] }),
      fetch(asset('ocr/ppocr/keys.txt'))
        .then((r) => r.text())
        .then((t) => t.split(/\r?\n/).filter((line) => line.length > 0))
    ])
    det = detSession
    rec = recSession
    dict = keys
    logLine('ocr.load', `${Date.now() - started}ms dict=${keys.length}`)
  })().catch((error) => {
    loading = null
    logLine('ocr.load.fail', error)
    throw error
  })
  await loading
}

/** 提前把识别引擎热起来，第一次框文字时不用等 */
export function warmUpOcr(): void {
  void loadEngine().catch(() => undefined)
}

function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(w))
  c.height = Math.max(1, Math.round(h))
  return c
}

/** canvas → 归一化 CHW float32（ImageNet 均值方差，检测模型用） */
function toDetTensor(canvas: HTMLCanvasElement): { data: Float32Array; w: number; h: number } {
  const { width, height } = canvas
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  const img = ctx.getImageData(0, 0, width, height).data
  const data = new Float32Array(3 * width * height)
  const plane = width * height
  const mean = [0.485, 0.456, 0.406]
  const std = [0.229, 0.224, 0.225]
  for (let i = 0; i < plane; i += 1) {
    const r = img[i * 4] / 255
    const g = img[i * 4 + 1] / 255
    const b = img[i * 4 + 2] / 255
    data[i] = (r - mean[0]) / std[0]
    data[plane + i] = (g - mean[1]) / std[1]
    data[plane * 2 + i] = (b - mean[2]) / std[2]
  }
  return { data, w: width, h: height }
}

/** 灰度 → 归一化 CHW float32（识别模型用，(x/255-0.5)/0.5） */
function toRecTensor(canvas: HTMLCanvasElement): { data: Float32Array; w: number; h: number } {
  const { width, height } = canvas
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  const img = ctx.getImageData(0, 0, width, height).data
  const data = new Float32Array(3 * width * height)
  const plane = width * height
  for (let i = 0; i < plane; i += 1) {
    const v = (0.299 * img[i * 4] + 0.587 * img[i * 4 + 1] + 0.114 * img[i * 4 + 2]) / 255
    const n = (v - 0.5) / 0.5
    data[i] = n
    data[plane + i] = n
    data[plane * 2 + i] = n
  }
  return { data, w: width, h: height }
}

/** DB 后处理：二值化 → 连通域 → 外接矩形 → 按面积/周长外扩 */
function postProcess(prob: Float32Array, w: number, h: number, scaleX: number, scaleY: number): LineBox[] {
  const seen = new Uint8Array(w * h)
  const boxes: LineBox[] = []
  const stack: number[] = []
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const start = y * w + x
      if (seen[start] || prob[start] <= DET_THRESHOLD) continue
      let minX = x
      let maxX = x
      let minY = y
      let maxY = y
      let sum = 0
      let count = 0
      seen[start] = 1
      stack.length = 0
      stack.push(start)
      while (stack.length) {
        const p = stack.pop()!
        const py = (p / w) | 0
        const px = p - py * w
        sum += prob[p]
        count += 1
        if (px < minX) minX = px
        if (px > maxX) maxX = px
        if (py < minY) minY = py
        if (py > maxY) maxY = py
        if (px > 0) {
          const q = p - 1
          if (!seen[q] && prob[q] > DET_THRESHOLD) {
            seen[q] = 1
            stack.push(q)
          }
        }
        if (px < w - 1) {
          const q = p + 1
          if (!seen[q] && prob[q] > DET_THRESHOLD) {
            seen[q] = 1
            stack.push(q)
          }
        }
        if (py > 0) {
          const q = p - w
          if (!seen[q] && prob[q] > DET_THRESHOLD) {
            seen[q] = 1
            stack.push(q)
          }
        }
        if (py < h - 1) {
          const q = p + w
          if (!seen[q] && prob[q] > DET_THRESHOLD) {
            seen[q] = 1
            stack.push(q)
          }
        }
      }
      const score = sum / Math.max(1, count)
      const bw = maxX - minX + 1
      const bh = maxY - minY + 1
      if (bw < 4 || bh < 4 || score < DET_BOX_THRESHOLD) continue
      // 检测输出的是“收缩后”的文本框，按面积/周长比向外扩，避免切掉笔画上下缘
      const pad = ((bw + 1) * (bh + 1) * DET_UNCLIP) / (2 * (bw + bh + 2))
      boxes.push({
        x0: (minX - pad) * scaleX,
        y0: (minY - pad) * scaleY,
        x1: (maxX + 1 + pad) * scaleX,
        y1: (maxY + 1 + pad) * scaleY
      })
    }
  }
  return boxes
}

/** 把检测框按“行”归组：纵向中心相近的算同一行，行内按 x 排序 */
function groupRows(boxes: LineBox[]): LineBox[][] {
  const sorted = boxes.slice().sort((a, b) => (a.y0 + a.y1) / 2 - (b.y0 + b.y1) / 2)
  const rows: LineBox[][] = []
  for (const box of sorted) {
    const cy = (box.y0 + box.y1) / 2
    const hh = box.y1 - box.y0
    const row = rows[rows.length - 1]
    if (row) {
      const ref = row[0]
      const refCy = (ref.y0 + ref.y1) / 2
      const refH = ref.y1 - ref.y0
      if (Math.abs(cy - refCy) < Math.max(refH, hh) * 0.5) {
        row.push(box)
        continue
      }
    }
    rows.push([box])
  }
  for (const row of rows) row.sort((a, b) => a.x0 - b.x0)
  return rows
}

/** 单行识别：裁切 → 缩放到高 48 → CTC 解码，返回文字和置信度 */
async function recognizeLineOnce(
  source: HTMLCanvasElement,
  box: LineBox,
  padY: number,
  padX: number
): Promise<{ text: string; conf: number }> {
  if (!rec || !dict) return { text: '', conf: 0 }
  const bh = box.y1 - box.y0
  const pad = Math.max(3, Math.round(bh * padY))
  const x0 = Math.max(0, Math.floor(box.x0) - padX)
  const y0 = Math.max(0, Math.floor(box.y0) - pad)
  const x1 = Math.min(source.width, Math.ceil(box.x1) + padX)
  const y1 = Math.min(source.height, Math.ceil(box.y1) + pad)
  const cw = x1 - x0
  const ch = y1 - y0
  if (cw < 4 || ch < 4) return { text: '', conf: 0 }
  const targetW = Math.max(16, Math.min(REC_MAX_WIDTH, Math.round((cw * REC_HEIGHT) / ch)))
  const line = makeCanvas(targetW, REC_HEIGHT)
  const ctx = line.getContext('2d', { willReadFrequently: true })!
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, targetW, REC_HEIGHT)
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(source, x0, y0, cw, ch, 0, 0, targetW, REC_HEIGHT)

  const { data, w, h } = toRecTensor(line)
  const output = await rec.run({ [rec.inputNames[0]]: new ort.Tensor('float32', data, [1, 3, h, w]) })
  const tensor = output[rec.outputNames[0]]
  const dims = tensor.dims as number[]
  const steps = dims[1]
  const classes = dims[2]
  const logits = tensor.data as Float32Array
  const chars = dict
  let prev = -1
  let text = ''
  let confSum = 0
  let confCount = 0
  for (let t = 0; t < steps; t += 1) {
    let best = 0
    let bestV = -Infinity
    let secondV = -Infinity
    const off = t * classes
    for (let c = 0; c < classes; c += 1) {
      const v = logits[off + c]
      if (v > bestV) {
        secondV = bestV
        bestV = v
        best = c
      } else if (v > secondV) {
        secondV = v
      }
    }
    if (best === 0 || best === prev) {
      prev = best
      continue
    }
    prev = best
    // 用 softmax 后的最高概率当作这一帧的把握程度
    const ex = Math.exp(bestV)
    const ex2 = Math.exp(secondV)
    confSum += ex / (ex + ex2)
    confCount += 1
    if (best >= 1 && best <= chars.length) text += chars[best - 1]
    else if (best === chars.length + 1) text += ' '
  }
  return { text, conf: confCount ? confSum / confCount : 0 }
}

/**
 * 单行识别：先用标准留白识别；把握不大时换两种裁切再试，取置信度最高的结果。
 * 这类二次尝试只发生在少数疑难行上，整体耗时增加有限。
 */
async function recognizeLine(source: HTMLCanvasElement, box: LineBox): Promise<string> {
  // 检测框常常把字的上下缘（尤其是“辶”“s”这类下缘笔画）切掉，主尝试就多留一些白
  const first = await recognizeLineOnce(source, box, 0.5, 4)
  if (!first.text || first.conf >= 0.93) return first.text
  const candidates = [first]
  candidates.push(await recognizeLineOnce(source, box, 0.8, 8))
  candidates.push(await recognizeLineOnce(source, box, 0.25, 0))
  candidates.sort((a, b) => b.conf - a.conf)
  return candidates[0].text || first.text
}

/** 识别一张 canvas，返回整理成段落的文字 */
export async function ocrCanvas(canvas: HTMLCanvasElement): Promise<string> {
  const run = queue.then(async () => {
    const started = Date.now()
    await loadEngine()
    if (!det) return ''
    const scale = Math.min(1, DET_MAX_SIDE / Math.max(canvas.width, canvas.height))
    const sw = Math.max(8, Math.round(canvas.width * scale))
    const sh = Math.max(8, Math.round(canvas.height * scale))
    const dw = Math.max(32, Math.ceil(sw / 32) * 32)
    const dh = Math.max(32, Math.ceil(sh / 32) * 32)
    const input = makeCanvas(dw, dh)
    const ctx = input.getContext('2d', { willReadFrequently: true })!
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, dw, dh)
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(canvas, 0, 0, sw, sh)

    const { data, w, h } = toDetTensor(input)
    const detOut = await det.run({ [det.inputNames[0]]: new ort.Tensor('float32', data, [1, 3, h, w]) })
    const probTensor = detOut[det.outputNames[0]]
    const pdims = probTensor.dims as number[]
    const ph = pdims[pdims.length - 2]
    const pw = pdims[pdims.length - 1]
    const boxes = postProcess(
      probTensor.data as Float32Array,
      pw,
      ph,
      (dw / pw) * (canvas.width / sw),
      (dh / ph) * (canvas.height / sh)
    )
    input.width = 0
    input.height = 0

    let lines: string[] = []
    if (!boxes.length) {
      // 没检测到整行（极窄的单个字、很短的数字），整块当一行识别
      lines = [await recognizeLine(canvas, { x0: 0, y0: 0, x1: canvas.width, y1: canvas.height })]
    } else {
      const rows = groupRows(boxes)
      for (const row of rows) {
        const parts: string[] = []
        for (const box of row) {
          const text = await recognizeLine(canvas, box)
          if (text) parts.push(text)
        }
        const joined = parts.join(' ')
        if (joined.trim()) lines.push(joined)
      }
    }
    const text = tidyRecognized(lines.join('\n'))
    logLine('ocr.recognize', `${Date.now() - started}ms boxes=${boxes.length} chars=${text.length}`)
    return text
  })
  queue = run.catch(() => undefined)
  return run
}
