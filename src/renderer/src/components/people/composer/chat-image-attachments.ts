// Client-side multi-image intake (file picker, paste, drag-drop) and compact data-URL encoding
// for People 1:1 DM, Private Mode, and unified group chat composers.
import {
  MAX_CHAT_ATTACHMENTS_TOTAL_BYTES,
  MAX_CHAT_IMAGE_ATTACHMENTS,
  MAX_CHAT_IMAGE_DATA_URL_BYTES,
  type ChatImageAttachment
} from '../../../../../shared/conversations/chat-attachments'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'

const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|bmp|avif|svg)$/i
const MAX_IMAGE_EDGE_PX = 1_600
const RECOMPRESS_THRESHOLD_BYTES = 350_000

export function isImageFile(file: File): boolean {
  if (file.type && file.type.toLowerCase().startsWith('image/')) {
    return true
  }
  return IMAGE_EXT_RE.test(file.name)
}

export function extractImageFilesFromList(files: FileList | readonly File[] | null): File[] {
  if (!files) {
    return []
  }
  return Array.from(files).filter(isImageFile)
}

export function extractImageFilesFromClipboard(clipboardData: DataTransfer | null): File[] {
  if (!clipboardData) {
    return []
  }
  const picked: File[] = []
  const seen = new Set<string>()
  const pushUnique = (file: File | null) => {
    if (!file || !isImageFile(file)) {
      return
    }
    const key = `${file.name}:${file.size}:${file.type}:${file.lastModified}`
    if (seen.has(key)) {
      return
    }
    seen.add(key)
    picked.push(file)
  }
  if (clipboardData.items) {
    for (const item of Array.from(clipboardData.items)) {
      if (item.kind === 'file') {
        pushUnique(item.getAsFile())
      }
    }
  }
  for (const file of Array.from(clipboardData.files ?? [])) {
    pushUnique(file)
  }
  return picked
}

function inferImageMimeType(file: File): string {
  if (file.type && file.type.toLowerCase().startsWith('image/')) {
    return file.type
  }
  const lower = file.name.toLowerCase()
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) {
    return 'image/jpeg'
  }
  if (lower.endsWith('.webp')) {
    return 'image/webp'
  }
  if (lower.endsWith('.gif')) {
    return 'image/gif'
  }
  return 'image/png'
}

async function readFileAsDataUrl(file: File): Promise<string> {
  if (typeof FileReader !== 'undefined') {
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          resolve(reader.result)
        } else {
          reject(new Error('Could not read image file'))
        }
      }
      reader.onerror = () => reject(reader.error ?? new Error('Could not read image file'))
      reader.readAsDataURL(file)
    })
  }
  const bytes = new Uint8Array(await file.arrayBuffer())
  let binary = ''
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!)
  }
  return `data:${inferImageMimeType(file)};base64,${btoa(binary)}`
}

async function maybeCompressImageDataUrl(
  dataUrl: string,
  mimeType: string
): Promise<{ dataUrl: string; mimeType: string; width?: number; height?: number }> {
  if (
    typeof document === 'undefined' ||
    typeof Image === 'undefined' ||
    mimeType === 'image/gif' ||
    mimeType === 'image/svg+xml'
  ) {
    return { dataUrl, mimeType }
  }
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext?.('2d')
  if (!ctx) {
    return { dataUrl, mimeType }
  }
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image()
      element.onload = () => resolve(element)
      element.onerror = () => reject(new Error('Image decode failed'))
      element.src = dataUrl
    })
    const width = img.naturalWidth || img.width
    const height = img.naturalHeight || img.height
    if (!width || !height) {
      return { dataUrl, mimeType }
    }
    const maxDim = Math.max(width, height)
    if (maxDim <= MAX_IMAGE_EDGE_PX && dataUrl.length <= RECOMPRESS_THRESHOLD_BYTES) {
      return { dataUrl, mimeType, width, height }
    }
    const scale = maxDim > MAX_IMAGE_EDGE_PX ? MAX_IMAGE_EDGE_PX / maxDim : 1
    const targetWidth = Math.max(1, Math.round(width * scale))
    const targetHeight = Math.max(1, Math.round(height * scale))
    canvas.width = targetWidth
    canvas.height = targetHeight
    ctx.drawImage(img, 0, 0, targetWidth, targetHeight)
    const targetMime = mimeType === 'image/png' ? 'image/webp' : 'image/jpeg'
    const encoded = canvas.toDataURL(targetMime, 0.82)
    if (encoded && encoded.startsWith('data:image/') && encoded.length < dataUrl.length) {
      return {
        dataUrl: encoded,
        mimeType: targetMime,
        width: targetWidth,
        height: targetHeight
      }
    }
    return { dataUrl, mimeType, width, height }
  } catch {
    return { dataUrl, mimeType }
  }
}

export async function encodeChatImageFile(file: File): Promise<ChatImageAttachment | null> {
  const mimeType = inferImageMimeType(file)
  const rawDataUrl = await readFileAsDataUrl(file)
  if (!rawDataUrl.startsWith('data:image/')) {
    return null
  }
  const processed = await maybeCompressImageDataUrl(rawDataUrl, mimeType)
  if (processed.dataUrl.length > MAX_CHAT_IMAGE_DATA_URL_BYTES) {
    return null
  }
  return {
    id: createNonSecureContextUuid(),
    kind: 'image',
    name: file.name || 'image.png',
    mimeType: processed.mimeType,
    dataUrl: processed.dataUrl,
    ...(processed.width !== undefined ? { width: processed.width } : {}),
    ...(processed.height !== undefined ? { height: processed.height } : {}),
    sizeBytes: file.size
  }
}

export async function prepareChatImageAttachments(
  files: readonly File[],
  existing: readonly ChatImageAttachment[]
): Promise<{ added: ChatImageAttachment[]; skippedTooMany: boolean; skippedTooLarge: boolean }> {
  const remainingSlots = Math.max(0, MAX_CHAT_IMAGE_ATTACHMENTS - existing.length)
  const skippedTooMany = files.length > remainingSlots
  const toProcess = files.slice(0, remainingSlots)
  let totalBytes = existing.reduce((sum, item) => sum + item.dataUrl.length, 0)
  const added: ChatImageAttachment[] = []
  let skippedTooLarge = false

  for (const file of toProcess) {
    const encoded = await encodeChatImageFile(file).catch(() => null)
    if (!encoded) {
      skippedTooLarge = true
      continue
    }
    if (totalBytes + encoded.dataUrl.length > MAX_CHAT_ATTACHMENTS_TOTAL_BYTES) {
      skippedTooLarge = true
      continue
    }
    totalBytes += encoded.dataUrl.length
    added.push(encoded)
  }

  return { added, skippedTooMany, skippedTooLarge }
}
