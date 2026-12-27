import { AlignmentType, Document, ImageRun, Packer, Paragraph, convertMillimetersToTwip } from 'docx'

export interface WordImage {
  data: Uint8Array
  width: number
  height: number
  /** 在 Word 中按 PDF 原始尺寸显示时的宽高（cm） */
  widthCm?: number
  heightCm?: number
}

export interface WordOptions {
  /** 每张图片单独一页 */
  onePerPage: boolean
  /** 版心最大宽度（cm），超出的图片等比缩小；A4 版心约 17.8cm */
  maxWidthCm?: number
  title?: string
}

const PX_PER_CM = 96 / 2.54

const A4 = {
  width: convertMillimetersToTwip(210),
  height: convertMillimetersToTwip(297)
}

export async function buildWord(images: WordImage[], options: WordOptions): Promise<ArrayBuffer> {
  const children: Paragraph[] = []
  const maxCm = options.maxWidthCm ?? 17.8

  if (options.title) {
    children.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { after: 240 },
        children: []
      })
    )
  }

  images.forEach((image, index) => {
    const ratio = image.height / image.width
    let width = image.widthCm ? image.widthCm * PX_PER_CM : maxCm * PX_PER_CM
    let height = image.heightCm ? image.heightCm * PX_PER_CM : width * ratio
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
        spacing: { before: index === 0 ? 0 : 240, after: 240 },
        pageBreakBefore: options.onePerPage && index > 0,
        children: [
          new ImageRun({
            type: 'png',
            data: image.data,
            transformation: { width, height }
          })
        ]
      })
    )
  })

  const doc = new Document({
    sections: [
      {
        properties: {
          page: {
            size: A4,
            margin: {
              top: convertMillimetersToTwip(18),
              bottom: convertMillimetersToTwip(18),
              left: convertMillimetersToTwip(16),
              right: convertMillimetersToTwip(16)
            }
          }
        },
        children
      }
    ]
  })

  return await Packer.toArrayBuffer(doc)
}
