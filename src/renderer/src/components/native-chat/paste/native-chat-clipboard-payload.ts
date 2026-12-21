import { isMacPlatform } from '../pane/routing/native-chat-shortcut'
import {
  clipboardEventPromptText,
  textOnlyLabelsCopiedFiles
} from '../../../../../shared/native-chat/input/composer/native-chat-clipboard-event'
import {
  extractUriListFilePaths,
  shouldPreferCopiedFilePaths
} from '../../conversations/files/chat-file-intake'
import { withPastedLinks } from './native-chat-pasted-links'
import type { ClipboardPasteImageProbe } from '../../../../../shared/clipboard/clipboard-paste-content'

/** Copied files whose text, if any, only names them: they attach as files, not prompt text. */
function copiesOnlyFiles(text: string, filePaths: readonly string[]): boolean {
  return filePaths.length > 0 && (text === '' || textOnlyLabelsCopiedFiles(text, filePaths))
}

/** Accept native pane clipboard events and React synthetic events. */
export type ClipboardEventLike = {
  clipboardData: DataTransfer | null
  preventDefault: () => void
  defaultPrevented: boolean
}

/** Use drop-style resolution only when every copied file has a local path and text contains labels alone. */
export function clipboardEventCopiedFilePaths(event: ClipboardEventLike): string[] {
  const plainText = event.clipboardData?.getData('text/plain') ?? ''
  const fs = window.api?.fs
  // The web fallback proxy fabricates methods absent from the concrete namespace.
  const getPathForFile = fs && 'getPathForFile' in fs ? fs.getPathForFile : undefined
  if (getPathForFile) {
    // Read files only once a path can resolve; Chromium encodes clipboard bitmaps synchronously here.
    const files = Array.from(event.clipboardData?.files ?? [])
    if (files.length > 0) {
      const paths: string[] = []
      let allResolved = true
      for (const file of files) {
        let path = ''
        try {
          path = getPathForFile(file)
        } catch {
          // A pasted bitmap has no file behind it.
        }
        if (!path) {
          allResolved = false
          break
        }
        paths.push(path)
      }
      if (allResolved && copiesOnlyFiles(plainText, paths)) {
        return paths
      }
    }
  }
  const uriPaths = extractUriListFilePaths(event.clipboardData)
  return copiesOnlyFiles(plainText, uriPaths) ? uriPaths : []
}

/** The event's prompt text, with any rich-text links kept as Markdown. */
export function clipboardEventPastedText(
  event: ClipboardEventLike,
  attachingFile: boolean
): string {
  return withPastedLinks(
    clipboardEventPromptText(event, attachingFile),
    event.clipboardData?.getData('text/html')
  )
}

/** Separate copied-file labels from prompt text; reuse eventFilePaths when the event already resolved them. */
type ClipboardPasteRead = {
  text: string
  copiedFilePaths: string[]
  /** Null when the read skipped the image check. */
  hasImage: boolean | null
  imageProbeError?: string
}

/** Image presence after a menu paste: the read's own check when it ran, else one more check. */
export async function clipboardPasteHasImage(
  read: ClipboardPasteRead | null,
  onError: (error: unknown) => void
): Promise<boolean> {
  if (read?.imageProbeError) {
    onError(new Error(read.imageProbeError))
    return false
  }
  if (read && read.hasImage !== null) {
    return read.hasImage
  }
  // A failed read (e.g. text too large) or a skipped check (web, or files beside prompt text) can still carry a picture.
  return window.api.ui.clipboardHasImage().then(
    (hasImage) => hasImage === true,
    (error) => {
      // A failed read already showed its own notice.
      if (read) {
        onError(error)
      }
      return false
    }
  )
}

export async function readClipboardPasteText(
  maxBytes: number,
  {
    eventFilePaths,
    imageProbe = 'without-text'
  }: { eventFilePaths?: string[]; imageProbe?: ClipboardPasteImageProbe } = {}
): Promise<ClipboardPasteRead> {
  const read = await window.api.ui.readClipboardPasteContent({
    maxBytes,
    linkHtml: true,
    imageProbe,
    skipFilePaths: eventFilePaths !== undefined
  })
  const { text, hasImage, imageProbeError } = read
  const filePaths = eventFilePaths ?? read.filePaths
  if (!shouldPreferCopiedFilePaths(text, filePaths, hasImage, isMacPlatform())) {
    return {
      text: copiesOnlyFiles(text, filePaths) ? text : withPastedLinks(text, read.linkHtml),
      copiedFilePaths: [],
      hasImage,
      imageProbeError
    }
  }
  return { text, copiedFilePaths: filePaths, hasImage, imageProbeError }
}

/** True when a DOM paste may carry a macOS Finder icon PNG or empty Files payload needing native read. */
export function shouldDisambiguateDomPaste(
  copiesFiles: boolean,
  hasFilesType: boolean,
  imageFile: File | null,
  text: string
): boolean {
  return (
    !copiesFiles &&
    (hasFilesType || (imageFile !== null && text !== '')) &&
    typeof window.api?.ui?.readClipboardPasteContent === 'function'
  )
}

/** Disambiguate macOS Finder icon-PNG / empty-Files DOM paste events via the native clipboard list. */
export function resolveNativeClipboardDomPaste({
  maxBytes,
  text,
  imageFile,
  attachFiles,
  canComplete,
  canPaste,
  insertTypedText,
  attachImage,
  onError
}: {
  maxBytes: number
  text: string
  imageFile: File | null
  attachFiles: (paths: string[]) => void | Promise<void>
  canComplete: () => boolean
  canPaste: () => boolean
  insertTypedText: (value: string) => boolean
  attachImage: (file: File) => void
  onError: (error: unknown) => void
}): void {
  void readClipboardPasteText(maxBytes, { imageProbe: 'files-without-text' }).then(
    (read) => {
      if (read.copiedFilePaths.length > 0) {
        if (canComplete()) {
          void attachFiles(read.copiedFilePaths)
        }
        return
      }
      if (text && canPaste()) {
        insertTypedText(text)
      }
      if (imageFile) {
        attachImage(imageFile)
      }
    },
    (error) => {
      if (canPaste()) {
        onError(error)
      }
    }
  )
}
