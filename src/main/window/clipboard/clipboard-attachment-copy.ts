// Copies chat attachments to the OS clipboard: files main fetched or wrote itself, never a path the
// renderer names.
import { randomUUID } from 'node:crypto'
import { lstat, readFile, realpath, writeFile } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { app, nativeImage } from 'electron'
import { isValidChatVoiceDataUrl } from '../../../shared/conversations/chat-attachments'
import {
  assertClipboardImageByteLengthWithinLimit,
  assertClipboardImageDimensionsWithinLimit
} from '../../../shared/clipboard/clipboard-image'
import type { ClipboardFileResult } from './clipboard-file-copy'
import { publishFileToClipboard } from './clipboard-file-publish'
import { writeClipboardPng } from './clipboard-formats'
import { clipboardImagePngBytes } from './clipboard-image-png-encode'
import {
  createRemoteClipboardTransferDirectory,
  scheduleRemoteClipboardTransferCleanup
} from './clipboard-remote-file-staging'
import { publishClipboardOperation } from './clipboard-text-publisher'

const VOICE_FILE_EXTENSIONS: Record<string, string> = {
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/aac': 'aac',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav'
}

/** The real path of a regular file inside `root`; null for a link, a folder or anything outside it. */
export async function containedRegularFile(root: string, filePath: string): Promise<string | null> {
  try {
    if (!(await lstat(filePath)).isFile()) {
      return null
    }
    const [realRoot, realFile] = await Promise.all([realpath(root), realpath(filePath)])
    return realFile.startsWith(realRoot + sep) ? realFile : null
  } catch {
    return null
  }
}

async function publishImageBitmap(filePath: string): Promise<boolean> {
  try {
    assertClipboardImageByteLengthWithinLimit((await lstat(filePath)).size)
    const buffer = await readFile(filePath)
    const image = nativeImage.createFromBuffer(buffer)
    if (image.isEmpty()) {
      return false
    }
    assertClipboardImageDimensionsWithinLimit(image.getSize())
    const png = clipboardImagePngBytes(buffer, image)
    await publishClipboardOperation(png.byteLength, () => writeClipboardPng(png))
    return true
  } catch {
    return false
  }
}

/** Copies a file from Knotport's own cache; an image main cannot decode is copied as its file. */
export async function copyCachedFileToClipboard(args: {
  cacheRoot: string
  filePath: string
  as: 'image' | 'file'
}): Promise<'image' | 'file' | null> {
  const filePath = await containedRegularFile(args.cacheRoot, args.filePath)
  if (!filePath) {
    return null
  }
  if (args.as === 'image' && (await publishImageBitmap(filePath))) {
    return 'image'
  }
  const result = await publishFileToClipboard(filePath, async (path) => ({ ok: true, path }))
  return result.ok ? 'file' : null
}

/** Voice messages live inside the chat as data; pasting one needs a real file behind it. */
export async function copyVoiceMessageToClipboard(dataUrl: unknown): Promise<ClipboardFileResult> {
  if (!isValidChatVoiceDataUrl(dataUrl)) {
    return { ok: false, reason: 'invalid-attachment' }
  }
  const mimeType = dataUrl.slice('data:'.length, dataUrl.search(/[;,]/)).toLowerCase()
  const bytes = Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64')
  if (bytes.byteLength === 0) {
    return { ok: false, reason: 'invalid-attachment' }
  }
  const tempRoot = app.getPath('temp')
  let filePath: string
  try {
    const folder = await createRemoteClipboardTransferDirectory(tempRoot, Date.now(), randomUUID())
    scheduleRemoteClipboardTransferCleanup(tempRoot, folder)
    filePath = join(folder, `Voice message.${VOICE_FILE_EXTENSIONS[mimeType] ?? 'webm'}`)
    await writeFile(filePath, bytes, { flag: 'wx', mode: 0o600 })
  } catch {
    return { ok: false, reason: 'staging-unavailable' }
  }
  return publishFileToClipboard(filePath, async (path) => ({ ok: true, path }))
}
