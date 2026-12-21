// Compact, payload-free attachment descriptors for previews. Classification matches the mobile apps,
// so the same message reads the same on every device.

export type ChatAttachmentPreview = {
  kind: 'image' | 'video' | 'voice' | 'location' | 'file'
  /** File name of a `file`, or place label of a `location`, when the sender gave one. */
  name?: string
}

const MAX_PREVIEW_NAME_CHARS = 255
const IMAGE_EXTENSION = /\.(?:png|jpe?g|gif|hei[cf]|webp|avif|svg|bmp|tiff?)$/i
const VIDEO_EXTENSION = /\.(?:mp4|mov|m4v|webm|3gpp?|avi|mkv)$/i

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function firstText(record: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'string' && value.trim()) {
      return value.replace(/\s+/g, ' ').trim().slice(0, MAX_PREVIEW_NAME_CHARS)
    }
  }
  return ''
}

/** The MIME type, else the one a data URL opens with; the payload itself is never scanned. */
function mimeTypeOf(record: Record<string, unknown>): string {
  const declared = firstText(record, 'mimeType', 'mime_type').toLowerCase()
  if (declared) {
    return declared
  }
  const url = record.dataUrl ?? record.data_url
  return typeof url === 'string' && url.startsWith('data:') ? url.slice(5, 37).toLowerCase() : ''
}

function classify(record: Record<string, unknown>): ChatAttachmentPreview {
  const kind = firstText(record, 'kind').toLowerCase()
  const mimeType = mimeTypeOf(record)
  const fileName = firstText(record, 'name', 'filename', 'file_name').split(/[\\/]/).at(-1)!.trim()
  if (
    kind === 'location' ||
    (typeof record.latitude === 'number' && typeof record.longitude === 'number')
  ) {
    const label = firstText(record, 'label', 'address', 'name')
    return { kind: 'location', ...(label ? { name: label } : {}) }
  }
  if (kind === 'voice' || kind === 'audio' || mimeType.startsWith('audio/')) {
    return { kind: 'voice' }
  }
  if (
    kind === 'image' ||
    mimeType.startsWith('image/') ||
    (!kind && IMAGE_EXTENSION.test(fileName))
  ) {
    return { kind: 'image' }
  }
  if (
    kind === 'video' ||
    mimeType.startsWith('video/') ||
    (!kind && VIDEO_EXTENSION.test(fileName))
  ) {
    return { kind: 'video' }
  }
  // "File" is the placeholder name for an unnamed document, so it is localized like a missing name.
  const named = !/^\.*$/.test(fileName) && fileName.toLowerCase() !== 'file'
  return { kind: 'file', ...(named ? { name: fileName } : {}) }
}

/** Reads raw message metadata, or metadata whose attachments are already compact previews. */
export function chatAttachmentPreviews(
  metadata: Record<string, unknown> | null | undefined
): ChatAttachmentPreview[] {
  const raw = metadata?.attachments
  if (!Array.isArray(raw)) {
    return []
  }
  return raw.filter(isRecord).map(classify)
}
