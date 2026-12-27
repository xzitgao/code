/**
 * 内置公式识别：Pix2Text-MFR（TrOCR 结构）ONNX 模型，纯前端推理。
 * 图片 → 384×384 归一化张量 → encoder → decoder 逐 token 贪心解码 → LaTeX。
 * 模型与 onnxruntime wasm 都放在 public/ 下随程序打包，完全离线。
 */
import * as ort from 'onnxruntime-web/wasm'
import { logLine } from './bridge'

const IMG_SIZE = 384
const MAX_TOKENS = 200
const DECODER_START = 2
const EOS_TOKEN = 2

export interface FormulaResult {
  latex: string
}

let encoder: ort.InferenceSession | null = null
let decoder: ort.InferenceSession | null = null
let vocabInv: Map<number, string> | null = null
let loading: Promise<void> | null = null
let queue: Promise<unknown> = Promise.resolve()

function asset(path: string): string {
  return new URL(path, document.baseURI).href
}

/** RoBERTa byte-level BPE 的字节↔字符映射 */
function buildByteMap(): Map<number, number> {
  const bs: number[] = []
  for (let i = 33; i <= 126; i += 1) bs.push(i)
  for (let i = 161; i <= 172; i += 1) bs.push(i)
  for (let i = 174; i <= 255; i += 1) bs.push(i)
  const cs = bs.slice()
  let n = 0
  for (let b = 0; b < 256; b += 1) {
    if (!bs.includes(b)) {
      bs.push(b)
      cs.push(256 + n)
      n += 1
    }
  }
  const map = new Map<number, number>()
  bs.forEach((b, i) => map.set(cs[i], b))
  return map
}
const byteMap = buildByteMap()

function decodeTokens(ids: number[]): string {
  if (!vocabInv) return ''
  let text = ''
  for (const id of ids) {
    const token = vocabInv.get(id)
    if (token === undefined) continue
    const bytes: number[] = []
    for (const ch of token) {
      const code = ch.codePointAt(0) ?? 0
      bytes.push(byteMap.get(code) ?? code)
    }
    text += new TextDecoder().decode(Uint8Array.from(bytes))
  }
  return text
}

/** 去掉 \mathrm{} / \mathbf{} 这类字体包裹，让 LaTeX 更好读也更好改 */
export function tidyLatex(raw: string): string {
  let s = raw.replace(/\s+/g, ' ').trim()
  const fonts = ['mathrm', 'mathbf', 'mathit', 'mathcal', 'mathsf', 'operatorname', 'text', 'rm', 'bf', 'it']
  for (let round = 0; round < 4; round += 1) {
    const before = s
    for (const f of fonts) {
      s = s.replace(new RegExp(`\\${f}\s*\{\s*([^{}]*?)\s*\}`, 'g'), '$1')
      s = s.replace(new RegExp(`\{\s*\\${f}\s+([^{}]*?)\s*\}`, 'g'), '$1')
    }
    s = s.replace(/\{\s*([^{}]*?)\s*\}/g, (m, inner: string) =>
      /^[A-Za-z0-9]$|^\[a-zA-Z]+$/.test(inner.trim()) ? inner.trim() : m
    )
    if (s === before) break
  }
  // 常见误读的修补：数字里的多空格、末尾多余的点
  s = s.replace(/([0-9]) ([0-9])/g, '$1$2')
  s = s.replace(/[.。]+$/, '')
  return s.trim()
}

async function ensureEngine(): Promise<void> {
  if (encoder && decoder && vocabInv) return
  if (loading) {
    await loading
    return
  }
  loading = (async () => {
    const started = Date.now()
    ort.env.wasm.numThreads = 1
    ort.env.wasm.wasmPaths = asset('ort/')
    ort.env.logLevel = 'error'
    const [encSession, decSession, tokenizer] = await Promise.all([
      ort.InferenceSession.create(asset('formula/encoder_model.onnx'), { executionProviders: ['wasm'] }),
      ort.InferenceSession.create(asset('formula/decoder_model.onnx'), { executionProviders: ['wasm'] }),
      fetch(asset('formula/tokenizer.json')).then((r) => r.json())
    ])
    encoder = encSession
    decoder = decSession
    const vocab = (tokenizer as { model: { vocab: Record<string, number> } }).model.vocab
    vocabInv = new Map(Object.entries(vocab).map(([token, id]) => [id, token]))
    logLine('formula.load', `${Date.now() - started}ms vocab=${vocabInv.size}`)
  })().catch((error) => {
    loading = null
    logLine('formula.load.fail', error)
    throw error
  })
  await loading
}

function toTensor(canvas: HTMLCanvasElement): Float32Array {
  const out = document.createElement('canvas')
  out.width = IMG_SIZE
  out.height = IMG_SIZE
  const ctx = out.getContext('2d')!
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, IMG_SIZE, IMG_SIZE)
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  const scale = Math.min(IMG_SIZE / canvas.width, IMG_SIZE / canvas.height)
  const dw = Math.max(1, Math.round(canvas.width * scale))
  const dh = Math.max(1, Math.round(canvas.height * scale))
  ctx.drawImage(canvas, Math.round((IMG_SIZE - dw) / 2), Math.round((IMG_SIZE - dh) / 2), dw, dh)
  const px = ctx.getImageData(0, 0, IMG_SIZE, IMG_SIZE).data
  const area = IMG_SIZE * IMG_SIZE
  const data = new Float32Array(area * 3)
  for (let i = 0; i < area; i += 1) {
    data[i] = (px[i * 4] / 255 - 0.5) / 0.5
    data[area + i] = (px[i * 4 + 1] / 255 - 0.5) / 0.5
    data[area * 2 + i] = (px[i * 4 + 2] / 255 - 0.5) / 0.5
  }
  out.width = 0
  out.height = 0
  return data
}

function argmax(data: Float32Array, offset: number, len: number): number {
  let best = 0
  let bestValue = -Infinity
  for (let i = 0; i < len; i += 1) {
    const v = data[offset + i]
    if (v > bestValue) {
      bestValue = v
      best = i
    }
  }
  return best
}

/** 把框里的公式图识别成 LaTeX */
export async function recognizeFormula(canvas: HTMLCanvasElement): Promise<string> {
  const pixels = toTensor(canvas)
  const run = queue.then(async () => {
    await ensureEngine()
    if (!encoder || !decoder) return ''
    const started = Date.now()
    const encOut = await encoder.run({
      pixel_values: new ort.Tensor('float32', pixels, [1, 3, IMG_SIZE, IMG_SIZE])
    })
    const hidden = encOut[encoder.outputNames[0]]
    const ids = [DECODER_START]
    for (let step = 0; step < MAX_TOKENS; step += 1) {
      const decOut = await decoder.run({
        input_ids: new ort.Tensor(
          'int64',
          BigInt64Array.from(ids.map((v) => BigInt(v))),
          [1, ids.length]
        ),
        encoder_hidden_states: hidden
      })
      const logits = decOut[decoder.outputNames[0]]
      const dims = logits.dims
      const vocabSize = dims[dims.length - 1]
      const next = argmax(logits.data as Float32Array, (ids.length - 1) * vocabSize, vocabSize)
      if (next === EOS_TOKEN) break
      ids.push(next)
    }
    const raw = decodeTokens(ids.slice(1))
    const latex = tidyLatex(raw)
    logLine('formula.recognize', `${Date.now() - started}ms tokens=${ids.length - 1} latex=${latex.slice(0, 80)}`)
    return latex
  })
  queue = run.catch(() => undefined)
  return run
}
