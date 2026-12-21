// Shared desktop clipboard file-paste intake (Cmd+V app-menu + DOM paste capture) with macOS
// Finder file-URL vs icon-PNG disambiguation. Used by People DM, Private Mode, and Group Chat.
import { useCallback, useEffect, type RefObject } from 'react'
import { APP_MENU_PASTE_EVENT } from '@/lib/clipboard/menu/app-menu-paste'
import { textOnlyLabelsCopiedFiles } from '../../../../../shared/native-chat/input/composer/native-chat-clipboard-event'
import { clipboardEventCopiedFilePaths } from '../../native-chat/paste/native-chat-clipboard-payload'
import { isMacPlatform } from '../../native-chat/pane/routing/native-chat-shortcut'
import { isImageFile } from '../../people/composer/chat-image-attachments'
import {
  extractAllFilesFromClipboard,
  extractUriListFilePaths,
  shouldPreferCopiedFilePaths
} from './chat-file-intake'

const CLIPBOARD_TEXT_CHECK_MAX_BYTES = 1_048_576

function shouldIgnoreMenuPasteInElement(activeElement: Element): boolean {
  return Boolean(
    activeElement.closest('[data-native-chat-find-bar]') ||
    activeElement.closest('[data-people-edit]') ||
    activeElement.closest('[role="dialog"]')
  )
}

export function useChatClipboardFilePaste({
  disabled,
  paneRootRef,
  onPaths,
  onFiles
}: {
  disabled: boolean
  paneRootRef: RefObject<HTMLElement | null>
  onPaths: (paths: readonly string[]) => void | Promise<void>
  onFiles: (files: readonly File[]) => void | Promise<void>
}): (event: React.ClipboardEvent) => void {
  const handlePasteCapture = useCallback(
    (event: React.ClipboardEvent) => {
      if (disabled || event.defaultPrevented) {
        return
      }
      const clipboardData = event.clipboardData
      if (!clipboardData) {
        return
      }

      // 1. Electron local file paths directly on the paste event (Finder / Explorer copy).
      const copiedPaths = clipboardEventCopiedFilePaths(event)
      if (copiedPaths.length > 0) {
        event.preventDefault()
        void onPaths(copiedPaths)
        return
      }

      // 2. text/uri-list file:// URLs when text/plain only labels those files (or is empty).
      const uriPaths = extractUriListFilePaths(clipboardData)
      const plainText = clipboardData.getData('text/plain') ?? ''
      if (
        uriPaths.length > 0 &&
        (plainText === '' || textOnlyLabelsCopiedFiles(plainText, uriPaths))
      ) {
        event.preventDefault()
        void onPaths(uriPaths)
        return
      }

      // 3. Direct File payloads (images + non-image files like .md, .pdf, .zip).
      const allFiles = extractAllFilesFromClipboard(clipboardData)
      if (allFiles.length > 0) {
        event.preventDefault()
        const hasNonImages = allFiles.some((file) => !isImageFile(file))
        if (hasNonImages) {
          void onFiles(allFiles)
          return
        }
        const readPasteContent = window.api?.ui?.readClipboardPasteContent
        // On macOS, Finder often puts a file icon PNG beside NSFilenamesPboardType / public.file-url.
        // Prefer the real copied file(s) over the Finder icon thumbnail.
        if (readPasteContent) {
          void readPasteContent({
            maxBytes: CLIPBOARD_TEXT_CHECK_MAX_BYTES
          })
            .then((read) => {
              if (shouldPreferCopiedFilePaths(read.text, read.filePaths, true, isMacPlatform())) {
                return onPaths(read.filePaths)
              }
              return onFiles(allFiles)
            })
            .catch(() => onFiles(allFiles))
          return
        }
        void onFiles(allFiles)
        return
      }

      // 4. Desktop clipboard advertises Files even when Chromium leaves clipboardData.files empty.
      const types = Array.from(clipboardData.types ?? [])
      const readPasteContent = window.api?.ui?.readClipboardPasteContent
      if (types.includes('Files') && readPasteContent) {
        event.preventDefault()
        void readPasteContent({
          maxBytes: CLIPBOARD_TEXT_CHECK_MAX_BYTES
        })
          .then((read) => {
            if (shouldPreferCopiedFilePaths(read.text, read.filePaths, false, isMacPlatform())) {
              return onPaths(read.filePaths)
            }
            return undefined
          })
          .catch(() => undefined)
      }
    },
    [disabled, onFiles, onPaths]
  )

  // Intercept macOS Edit -> Paste (Cmd+V) before handleAppMenuPasteRequest pastes a Finder
  // file's filename string into <textarea> composers or skips NSFilenamesPboardType.
  useEffect(() => {
    if (disabled) {
      return
    }
    const readPasteContent = window.api?.ui?.readClipboardPasteContent
    const performNativePaste = window.api?.ui?.performNativePaste
    if (!readPasteContent || !performNativePaste) {
      return
    }
    const onAppMenuPaste = (event: Event & { detail?: unknown }): void => {
      if (event.defaultPrevented) {
        return
      }
      const root = paneRootRef.current
      const activeElement = document.activeElement
      if (!root || !(activeElement instanceof Element) || !root.contains(activeElement)) {
        return
      }
      if (shouldIgnoreMenuPasteInElement(activeElement)) {
        return
      }
      event.preventDefault()
      const mode =
        event.detail === 'paste-and-match-style' ? 'paste-and-match-style' : ('paste' as const)
      void readPasteContent({
        maxBytes: CLIPBOARD_TEXT_CHECK_MAX_BYTES,
        imageProbe: 'without-text'
      })
        .then((read) => {
          if (
            shouldPreferCopiedFilePaths(read.text, read.filePaths, read.hasImage, isMacPlatform())
          ) {
            return onPaths(read.filePaths)
          }
          if (document.activeElement === activeElement) {
            performNativePaste({ mode })
          }
          return undefined
        })
        .catch(() => {
          if (document.activeElement === activeElement) {
            performNativePaste({ mode })
          }
        })
    }
    // Capture phase runs before any bubble-phase paste bridge (e.g. context menu bridge) on the same pane.
    window.addEventListener(APP_MENU_PASTE_EVENT, onAppMenuPaste, true)
    return () => window.removeEventListener(APP_MENU_PASTE_EVENT, onAppMenuPaste, true)
  }, [disabled, onPaths, paneRootRef])

  return handlePasteCapture
}
