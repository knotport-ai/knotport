// Shared desktop file intake helpers (clipboard Finder disambiguation, Electron webUtils path
// resolution, and local-path File materialization) used across People DM, Private Mode,
// Unified Group, Bot Chat, and Task Item composers.
import { userNamedFileAccess } from '@/lib/files/access/local-file-access'
import { hasOsFileDragTypes } from '@/lib/files/drop/os-file-drop-cancellation-guard'
import { textOnlyLabelsCopiedFiles } from '../../../../../shared/native-chat/input/composer/native-chat-clipboard-event'
import { isImageFile } from '../../people/composer/chat-image-attachments'

const IMAGE_PATH_EXT_RE = /\.(png|jpe?g|gif|webp|bmp|avif|svg)$/i
const READ_CHUNK_BYTES = 512 * 1024

export type DroppedChatFile = {
  file: File
  path: string | null
}

export type LocalFileReadResult =
  | { kind: 'file'; file: File }
  | { kind: 'directory' }
  | { kind: 'too-large' }
  | { kind: 'error' }

export function isImageFilePath(filePath: string): boolean {
  const segment = filePath.split(/[\\/]/).pop() ?? filePath
  return IMAGE_PATH_EXT_RE.test(segment)
}

/**
 * Decide whether native clipboard file paths represent real copied files (e.g. Finder Cmd+C of
 * `.md`, `.pdf`, `.zip`, images, or multi-file selections) rather than plain text or a screenshot
 * tool's temporary image backing file.
 */
export function shouldPreferCopiedFilePaths(
  text: string,
  filePaths: readonly string[],
  hasImage: boolean | null,
  isMac: boolean
): boolean {
  if (filePaths.length === 0) {
    return false
  }
  const copiesOnlyFiles = text === '' || textOnlyLabelsCopiedFiles(text, filePaths)
  if (!copiesOnlyFiles) {
    return false
  }
  // Finder always puts the copied file name(s) in text/plain alongside the file URLs.
  if (text !== '') {
    return true
  }
  // Multiple files or any non-image file (.md, .pdf, .zip, code, etc.) are always real files,
  // never a Finder icon thumbnail masquerading as an image paste.
  if (filePaths.length > 1 || filePaths.some((entry) => !isImageFilePath(entry))) {
    return true
  }
  // Single image path with empty text and a raw clipboard bitmap on macOS is typically a
  // screenshot utility's backing file; prefer the bitmap image payload directly.
  if (isMac && hasImage === true) {
    return false
  }
  return true
}

export function getElectronFilePath(file: File): string | null {
  const fs = window.api?.fs
  const getPathForFile = fs && 'getPathForFile' in fs ? fs.getPathForFile : undefined
  if (!getPathForFile) {
    return null
  }
  try {
    const resolved = getPathForFile(file)
    return typeof resolved === 'string' && resolved.length > 0 ? resolved : null
  } catch {
    return null
  }
}

export function extractUriListFilePaths(
  clipboardData: Pick<DataTransfer, 'getData'> | null
): string[] {
  const raw = clipboardData?.getData('text/uri-list') ?? ''
  if (!raw) {
    return []
  }
  const paths: string[] = []
  for (const line of raw.split(/\r\n|\r|\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#') || !trimmed.startsWith('file://')) {
      continue
    }
    try {
      const parsed = new URL(trimmed)
      if (parsed.protocol !== 'file:') {
        continue
      }
      const decoded = decodeURIComponent(parsed.pathname)
      if (!decoded) {
        continue
      }
      // On Windows file:///C:/foo has a leading slash before the drive letter.
      const normalized = /^\/[A-Za-z]:\//.test(decoded) ? decoded.slice(1) : decoded
      paths.push(normalized)
    } catch {
      // Ignore malformed URI entries.
    }
  }
  return paths
}

/** Extract both image and non-image File objects from a paste event without duplicating items. */
export function extractAllFilesFromClipboard(clipboardData: DataTransfer | null): File[] {
  if (!clipboardData) {
    return []
  }
  const files = Array.from(clipboardData.files ?? [])
  if (files.length > 0) {
    return files
  }
  const picked: File[] = []
  for (const item of Array.from(clipboardData.items ?? [])) {
    const file = item.kind === 'file' ? item.getAsFile() : null
    if (file) {
      picked.push(file)
    }
  }
  return picked
}

export function hasChatFileDragTypes(
  dataTransfer: Pick<DataTransfer, 'types'> | null | undefined
): boolean {
  if (!dataTransfer) {
    return false
  }
  if (hasOsFileDragTypes(dataTransfer.types)) {
    return true
  }
  return Array.from(dataTransfer.types ?? []).includes('Files')
}

export function extractDroppedEntries(dataTransfer: DataTransfer | null): {
  entries: DroppedChatFile[]
  skippedDirectories: number
} {
  if (!dataTransfer) {
    return { entries: [], skippedDirectories: 0 }
  }
  let skippedDirectories = 0
  const directoryNames = new Set<string>()
  const items = Array.from(dataTransfer.items ?? [])
  for (const item of items) {
    const entry =
      typeof (item as DataTransferItem & { webkitGetAsEntry?: () => FileSystemEntry | null })
        .webkitGetAsEntry === 'function'
        ? (
            item as DataTransferItem & { webkitGetAsEntry: () => FileSystemEntry | null }
          ).webkitGetAsEntry()
        : null
    if (entry?.isDirectory) {
      skippedDirectories += 1
      if (entry.name) {
        directoryNames.add(entry.name)
      }
    }
  }
  const entries: DroppedChatFile[] = []
  for (const file of Array.from(dataTransfer.files ?? [])) {
    if (directoryNames.has(file.name) && file.size === 0 && !file.type) {
      continue
    }
    entries.push({ file, path: getElectronFilePath(file) })
  }
  return { entries, skippedDirectories }
}

export function splitDroppedEntriesByImage(entries: readonly DroppedChatFile[]): {
  images: DroppedChatFile[]
  documents: DroppedChatFile[]
} {
  const images: DroppedChatFile[] = []
  const documents: DroppedChatFile[] = []
  for (const entry of entries) {
    if (isImageFile(entry.file) || (entry.path ? isImageFilePath(entry.path) : false)) {
      images.push(entry)
    } else {
      documents.push(entry)
    }
  }
  return { images, documents }
}

const MIME_TYPE_BY_EXTENSION: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  avif: 'image/avif',
  svg: 'image/svg+xml',
  md: 'text/markdown',
  markdown: 'text/markdown',
  pdf: 'application/pdf',
  zip: 'application/zip',
  csv: 'text/csv',
  txt: 'text/plain',
  json: 'application/json',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
}

export function inferMimeTypeFromFileName(name: string): string {
  const dot = name.lastIndexOf('.')
  if (dot === -1) {
    return 'application/octet-stream'
  }
  return MIME_TYPE_BY_EXTENSION[name.slice(dot + 1).toLowerCase()] ?? 'application/octet-stream'
}

export async function readFileAsBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  const chunks: string[] = []
  const stride = 0x8000
  for (let offset = 0; offset < bytes.length; offset += stride) {
    chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + stride)))
  }
  return btoa(chunks.join(''))
}

function decodeBase64Bytes(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64)
  const out = new Uint8Array(new ArrayBuffer(binary.length))
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i)
  }
  return out
}

/** Read a user-pasted or dropped local file path into a browser File via authorized IPC chunks. */
export async function readLocalPathAsFile(
  filePath: string,
  maxBytes: number
): Promise<LocalFileReadResult> {
  const fs = window.api?.fs
  if (!fs?.stat || !fs.readFileChunk) {
    return { kind: 'error' }
  }
  const access = userNamedFileAccess()
  let statResult: { size: number; isDirectory: boolean; mtime: number }
  try {
    statResult = await fs.stat({ filePath, access })
  } catch {
    return { kind: 'error' }
  }
  if (statResult.isDirectory) {
    return { kind: 'directory' }
  }
  if (statResult.size > maxBytes) {
    return { kind: 'too-large' }
  }
  const name = filePath.split(/[\\/]/).pop() || 'file'
  const mimeType = inferMimeTypeFromFileName(name)
  if (statResult.size === 0) {
    return { kind: 'file', file: new File([], name, { type: mimeType }) }
  }
  const parts: Uint8Array<ArrayBuffer>[] = []
  let offset = 0
  try {
    while (offset < statResult.size) {
      const length = Math.min(READ_CHUNK_BYTES, statResult.size - offset)
      const chunk = await fs.readFileChunk({ filePath, access, offset, length })
      if (chunk.bytesRead <= 0) {
        break
      }
      parts.push(decodeBase64Bytes(chunk.contentBase64))
      offset += chunk.bytesRead
      if (chunk.eof) {
        break
      }
    }
  } catch {
    return { kind: 'error' }
  }
  return {
    kind: 'file',
    file: new File(parts, name, { type: mimeType, lastModified: statResult.mtime })
  }
}
