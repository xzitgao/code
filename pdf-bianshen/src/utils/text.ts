const CJK = '\u3000-\u303f\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef'
const CJK_CHAR = new RegExp(`[${CJK}]`)
const AFTER_CJK = new RegExp(`([${CJK}])\s+`, 'g')
const BEFORE_CJK = new RegExp(`\s+([${CJK}])`, 'g')

function isCjkChar(ch: string | undefined): boolean {
  return !!ch && CJK_CHAR.test(ch)
}

/** 清理单行：中文之间的空格去掉，数字小数点两侧的空格也去掉 */
export function cleanLine(input: string): string {
  let text = input.replace(/\u00a0/g, ' ').replace(/\u3000/g, ' ')
  text = text.replace(AFTER_CJK, '$1')
  text = text.replace(BEFORE_CJK, '$1')
  text = text.replace(/(\d)\s*[．.]\s*(\d)/g, '$1.$2')
  text = text.replace(/\s*([,;:!?%])\s*/g, '$1 ')
  text = text.replace(/\(\s+/g, '(').replace(/\s+\)/g, ')')
  text = text.replace(/[ \t]{2,}/g, ' ')
  return text.trim()
}

const SENTENCE_END = /[。！？；：!?;:]$/
const NEW_BLOCK_START = /^([0-9一二三四五六七八九十]+[.、．)）]|[（(]?[0-9]+[)）]|[·•▪◆※]|第[一二三四五六七八九十0-9]+)/

function visibleLength(text: string): number {
  return text.replace(/\s/g, '').length
}

/**
 * 把多行（视觉换行 / OCR 逐行结果）拼成通顺的段落：
 * 只有“看起来是折行”的行才拼回上一行（行宽接近最长行），
 * 短行、句子结束、新条目一律另起一段，这样标题、选项不会被揉成一段。
 */
export function mergeLines(lines: string[]): string {
  const cleaned = lines.map(cleanLine).filter((line) => line.length > 0)
  if (!cleaned.length) return ''
  const maxLen = Math.max(...cleaned.map(visibleLength))

  const paragraphs: string[] = []
  let buffer = ''
  let lastLen = 0

  for (const line of cleaned) {
    if (!buffer) {
      buffer = line
      lastLen = visibleLength(line)
      continue
    }
    const prevChar = buffer.slice(-1)
    const nextChar = line.slice(0, 1)
    const endsSentence = SENTENCE_END.test(buffer)
    const startsNewBlock = NEW_BLOCK_START.test(line)
    const looksWrapped = lastLen >= maxLen * 0.72

    if (endsSentence || startsNewBlock || !looksWrapped) {
      paragraphs.push(buffer)
      buffer = line
      lastLen = visibleLength(line)
      continue
    }

    if (isCjkChar(prevChar) || isCjkChar(nextChar)) {
      buffer += line
    } else if (/[A-Za-z0-9,.;:%)]$/.test(buffer)) {
      buffer += ' ' + line
    } else {
      buffer += line
    }
    lastLen = visibleLength(line)
  }
  if (buffer) paragraphs.push(buffer)
  return paragraphs.join('\n').trim()
}

/** 去掉识别结果里常见的手写噪声（纯符号行等） */
export function tidyRecognized(text: string): string {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.replace(/[\s\p{P}\p{S}]/gu, '').length > 0)
  return mergeLines(lines)
}
