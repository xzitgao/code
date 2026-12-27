import { save } from '@tauri-apps/plugin-dialog'
import { invoke } from '@tauri-apps/api/core'

export const isTauri =
  typeof window !== 'undefined' && ('__TAURI_INTERNALS__' in window || '__TAURI__' in window)

export function toBase64(bytes: ArrayBuffer): string {
  const view = new Uint8Array(bytes)
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < view.length; i += chunk) {
    binary += String.fromCharCode.apply(null, Array.from(view.subarray(i, i + chunk)) as unknown as number[])
  }
  return btoa(binary)
}

/** 读整个 PDF 文件：优先走二进制 IPC（一次往返、零拷贝），失败再退回 base64 分块读 */
export async function readPdfBytes(path: string): Promise<ArrayBuffer> {
  if (!isTauri) throw new Error('非桌面环境')
  try {
    const buf = await invoke<ArrayBuffer>('read_file_all', { path })
    if (buf && (buf as ArrayBuffer).byteLength) return buf
  } catch {
    // 老版本命令不存在时走下面的兜底
  }
  const size = await invoke<number>('file_size', { path })
  const chunkSize = 8 * 1024 * 1024
  const bytes = new Uint8Array(size)
  let offset = 0
  while (offset < size) {
    const length = Math.min(chunkSize, size - offset)
    const chunk = await invoke<string>('read_file_chunk', { path, offset, length })
    const binary = atob(chunk)
    bytes.set(Uint8Array.from(binary, (c) => c.charCodeAt(0)), offset)
    offset += length
  }
  return bytes.buffer
}

export async function writeTextFile(path: string, text: string): Promise<void> {
  const bytes = new TextEncoder().encode(text)
  await invoke('write_file_at', { path, dataBase64: toBase64(bytes.buffer as ArrayBuffer) })
}

/** 弹出保存对话框并写入文件；浏览器开发态退化为直接下载 */
export async function saveBinaryFile(defaultName: string, data: ArrayBuffer, filterName = 'Word 文档', ext = 'docx'): Promise<boolean> {
  if (isTauri) {
    const path = await save({
      defaultPath: defaultName,
      filters: [{ name: filterName, extensions: [ext] }]
    })
    if (!path) return false
    await invoke('write_file_at', { path, dataBase64: toBase64(data) })
    return true
  }
  const blob = new Blob([data])
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = defaultName
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 3000)
  return true
}
