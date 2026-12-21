import { hasBinaryFileExtension } from '../../../../../shared/file-preview/binary-file-extensions'
import { create } from 'zustand'
import { isLocalDesktopHost } from '@/app-shell/platform/web-client-location'
import { basename } from '@/lib/path'
import { isAbsoluteChatPath } from '../../../../../shared/native-chat/attachments/native-chat-text-attachment-references'
import {
  filePreviewExtension,
  filePreviewForPath
} from '../../../../../shared/file-preview/file-preview-kind'

export type BrowserFilePreview = {
  name: string
  focusReturn: HTMLElement | null
} & (
  | { path: string; contained?: boolean }
  | { download: () => Promise<void>; fetchPath: () => Promise<string> }
)

export const useBrowserFilePreview = create<{ file: BrowserFilePreview | null }>(() => ({
  file: null
}))

const textDocumentExtensions = new Set([
  '.html',
  '.htm',
  '.md',
  '.mdx',
  '.markdown',
  '.csv',
  '.tsv',
  '.txt',
  '.rtf'
])

export function isBrowserPreviewDocument(path: string): boolean {
  return (
    filePreviewForPath(path) !== null ||
    hasBinaryFileExtension(path) ||
    textDocumentExtensions.has(filePreviewExtension(path))
  )
}

function focusedElement(): HTMLElement | null {
  if (typeof document === 'undefined') {
    return null
  }
  return document.activeElement instanceof HTMLElement ? document.activeElement : null
}

export function openLocalBrowserFilePreview(path: string, contained = false): boolean {
  if (
    !isLocalDesktopHost() ||
    !isAbsoluteChatPath(path) ||
    path.includes('\0') ||
    /[\\/]$/.test(path)
  ) {
    return false
  }
  // The main-process filesystem and shell handlers validate and canonicalize the user-selected path.
  useBrowserFilePreview.setState({
    file: { path, name: basename(path), contained, focusReturn: focusedElement() }
  })
  return true
}

export function openSharedBrowserFilePreview(
  name: string,
  fetchPath: () => Promise<string>,
  download: () => Promise<void>
): void {
  useBrowserFilePreview.setState({
    file: { name, fetchPath, download, focusReturn: focusedElement() }
  })
}

export function getOpenBrowserFilePreviewPath(): string | null {
  const file = useBrowserFilePreview.getState().file
  return file && 'path' in file ? file.path : null
}

export function closeBrowserFilePreview(file: BrowserFilePreview): void {
  if (useBrowserFilePreview.getState().file === file) {
    useBrowserFilePreview.setState({ file: null })
  }
}
