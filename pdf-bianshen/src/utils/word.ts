import {
  AlignmentType,
  Document,
  ImageRun,
  LineRuleType,
  Packer,
  Paragraph,
  TextRun,
  convertMillimetersToTwip
} from 'docx'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'

export type WordBlock =
  | { kind: 'text'; text: string }
  | {
      kind: 'image'
      data: Uint8Array
      width: number
      height: number
      /** 按 PDF 原始尺寸换算出的宽高（cm） */
      widthCm: number
      heightCm: number
    }
  /** omml：由 LaTeX 转换来的 Word 公式 XML（<m:oMath>…） */
  | { kind: 'formula'; omml: string }

export interface WordOptions {
  fontSizePt: number
  firstLineIndent: boolean
  onePerPage: boolean
  fontName?: string
  /** 版心最大宽度（cm），超出时等比缩小 */
  maxWidthCm?: number
}

const PX_PER_CM = 96 / 2.54

const A4 = {
  width: convertMillimetersToTwip(210),
  height: convertMillimetersToTwip(297)
}

/** 组装 Word：文字按段落排，图片按 PDF 原尺寸插入，顺序完全按传入的 blocks 顺序 */
export async function buildWord(blocks: WordBlock[], options: WordOptions): Promise<ArrayBuffer> {
  const children: Paragraph[] = []
  const maxCm = options.maxWidthCm ?? 17
  const fontName = options.fontName ?? '宋体'
  const halfPoints = Math.round(options.fontSizePt * 2)
  const indentTwip = Math.round(options.fontSizePt * 20 * 2)

  let imageIndex = 0
  const formulas: { mark: string; omml: string }[] = []
  blocks.forEach((block, index) => {
    if (block.kind === 'formula') {
      const mark = `PDFBSMATH${index}X`
      formulas.push({ mark, omml: block.omml })
      children.push(
        new Paragraph({
          spacing: { before: 60, after: 60 },
          children: [new TextRun({ text: mark })]
        })
      )
      return
    }
    if (block.kind === 'text') {
      const paragraphs = block.text.split(/\n+/).filter((line) => line.trim().length > 0)
      paragraphs.forEach((line, lineIndex) => {
        children.push(
          new Paragraph({
            alignment: AlignmentType.JUSTIFIED,
            spacing: {
              before: index === 0 && lineIndex === 0 ? 0 : 60,
              after: 60,
              line: 340,
              lineRule: LineRuleType.AUTO
            },
            indent: options.firstLineIndent ? { firstLine: indentTwip } : undefined,
            children: [
              new TextRun({
                text: line,
                size: halfPoints,
                font: { ascii: 'Times New Roman', hAnsi: 'Times New Roman', eastAsia: fontName }
              })
            ]
          })
        )
      })
      return
    }

    const ratio = block.height / block.width
    let width = block.widthCm ? block.widthCm * PX_PER_CM : maxCm * PX_PER_CM
    let height = block.heightCm ? block.heightCm * PX_PER_CM : width * ratio
    if (width / PX_PER_CM > maxCm) {
      const k = (maxCm * PX_PER_CM) / width
      width *= k
      height *= k
    }
    width = Math.round(width)
    height = Math.round(height)
    children.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 120, after: 120 },
        pageBreakBefore: options.onePerPage && imageIndex > 0,
        children: [
          new ImageRun({
            type: 'png',
            data: block.data,
            transformation: { width, height }
          })
        ]
      })
    )
    imageIndex += 1
  })

  if (!children.length) {
    children.push(new Paragraph({ children: [new TextRun({ text: '' })] }))
  }

  const doc = new Document({
    sections: [
      {
        properties: {
          page: {
            size: A4,
            margin: {
              top: convertMillimetersToTwip(25),
              bottom: convertMillimetersToTwip(25),
              left: convertMillimetersToTwip(20),
              right: convertMillimetersToTwip(20)
            }
          }
        },
        children
      }
    ]
  })

  const buffer = await Packer.toArrayBuffer(doc)
  if (!formulas.length) return buffer
  return injectFormulas(buffer, formulas)
}

/** 把占位段落替换成 Word 原生公式（OMML）。docx 库不支持直接写公式节点，只能事后改 XML。 */
function injectFormulas(buffer: ArrayBuffer, formulas: { mark: string; omml: string }[]): ArrayBuffer {
  const files = unzipSync(new Uint8Array(buffer))
  let xml = strFromU8(files['word/document.xml'])
  for (const { mark, omml } of formulas) {
    const at = xml.indexOf(mark)
    if (at < 0) continue
    const p1 = xml.lastIndexOf('<w:p ', at)
    const p2 = xml.lastIndexOf('<w:p>', at)
    const start = Math.max(p1, p2)
    if (start < 0) continue
    const end = xml.indexOf('</w:p>', at)
    if (end < 0) continue
    const paragraph =
      '<w:p><w:pPr><w:jc w:val="center"/></w:pPr>' +
      '<m:oMathPara><m:oMathParaPr><m:jc m:val="center"/></m:oMathParaPr>' +
      omml +
      '</m:oMathPara></w:p>'
    xml = xml.slice(0, start) + paragraph + xml.slice(end + '</w:p>'.length)
  }
  files['word/document.xml'] = strToU8(xml)
  const packed = zipSync(files, { level: 6 })
  return packed.buffer.slice(packed.byteOffset, packed.byteOffset + packed.byteLength) as ArrayBuffer
}
