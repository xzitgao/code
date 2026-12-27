/**
 * 文字识别资源检查：public/ocr/ppocr 下应自带 PP-OCR 的三个文件
 * （det.onnx 检测、rec.onnx 识别、keys.txt 字典）。它们随 dist 内嵌进 exe，
 * 所以软件完全离线、不需要系统装任何语言包。
 * 若文件缺失，尝试从 scratch/ocr-model-v5 补齐（仅开发机有）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(root, 'public', 'ocr', 'ppocr')
const cache = path.join(root, 'scratch', 'ocr-model-v5')

const files = [
  ['det.onnx', 'det.onnx'],
  ['rec.onnx', 'rec_v4_mobile.onnx'],
  ['keys.txt', 'ppocr_keys_v1.txt']
]

fs.mkdirSync(outDir, { recursive: true })
let total = 0
for (const [target, source] of files) {
  const dest = path.join(outDir, target)
  if (!fs.existsSync(dest)) {
    const from = path.join(cache, source)
    if (fs.existsSync(from)) {
      fs.copyFileSync(from, dest)
      console.log(`[ocr-assets] 从缓存补齐 ${target}`)
    } else {
      console.warn(`[ocr-assets] 缺少 ${target}，识别会不可用`)
      continue
    }
  }
  total += fs.statSync(dest).size
}
console.log(`[ocr-assets] PP-OCR 引擎文件共 ${(total / 1048576).toFixed(1)} MB`)