export interface Region {
  x: number
  y: number
  w: number
  h: number
}

/** 从整页 canvas 裁出归一化区域（按像素对齐，白底填充，避免透明边） */
export function cropCanvas(source: HTMLCanvasElement, region: Region): HTMLCanvasElement {
  const sx = Math.max(0, Math.round(region.x * source.width))
  const sy = Math.max(0, Math.round(region.y * source.height))
  const sw = Math.min(source.width - sx, Math.round(region.w * source.width))
  const sh = Math.min(source.height - sy, Math.round(region.h * source.height))
  const out = document.createElement('canvas')
  out.width = Math.max(1, sw)
  out.height = Math.max(1, sh)
  const ctx = out.getContext('2d')!
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, out.width, out.height)
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, sw, sh)
  return out
}

export function canvasToBytes(canvas: HTMLCanvasElement): Uint8Array {
  const dataUrl = canvas.toDataURL('image/png')
  const base64 = dataUrl.split(',')[1] ?? ''
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

export function canvasToBase64(canvas: HTMLCanvasElement): string {
  return canvas.toDataURL('image/png').split(',')[1] ?? ''
}
