import { useNativeChatPasteDestination } from './native-chat-paste-destination'
import { useCallback } from 'react'
import { useNativeChatClipboardImagePaste } from './use-native-chat-clipboard-image-paste'
import { useNativeChatPasteLifetime } from './use-native-chat-paste-lifetime'
import { assertClipboardTextWithinLimit } from '../../../../../shared/clipboard/clipboard-text'
import { setNativeChatPasteFailure } from '../composer/controls/native-chat-composer-notice'
import { NATIVE_CHAT_CONTEXT_PASTE_MAX_BYTES } from './native-chat-context-paste-limit'
import { isMacPlatform } from '../pane/routing/native-chat-shortcut'
import { isRemoteWebClientLocation } from '@/app-shell/platform/web-client-location'
import {
  clipboardEventCopiedFilePaths,
  clipboardEventPastedText,
  clipboardPasteHasImage,
  readClipboardPasteText,
  resolveNativeClipboardDomPaste,
  shouldDisambiguateDomPaste,
  type ClipboardEventLike
} from './native-chat-clipboard-payload'
import { clipboardEventImageFile } from '../../../../../shared/native-chat/input/composer/native-chat-clipboard-event'
import {
  nativeChatLocalAttachmentUnsupportedNotice,
  nativeChatWorktreeNotReadyNotice
} from '../attachments/intake/native-chat-attachment-notices'

import { ownerAcceptsClipboardImage } from './native-chat-clipboard-image-save'

import type { UseNativeChatComposerPasteArgs } from './native-chat-composer-paste-options'

export function useNativeChatComposerPaste({
  targetKey,
  attachmentScopeKey,
  disabled,
  caret,
  resolveAttachmentOwner,
  attachCopiedFiles,
  captureCopiedFiles,
  captureExternalPaths,
  pastedLocalFiles,
  beginPendingImageAttachment,
  resolvePendingImageAttachment,
  revealPendingImageAttachment,
  dropPendingImageAttachment,
  insertTypedText,
  setCaret,
  setNotice
}: UseNativeChatComposerPasteArgs) {
  const {
    lifetime,
    startImageChip,
    startClipboardImageChip,
    startClipboardCandidateChips,
    dropImagePaste
  } = useNativeChatPasteLifetime({
    targetKey,
    attachmentScopeKey,
    beginPendingImageAttachment,
    revealPendingImageAttachment,
    dropPendingImageAttachment
  })
  const { canPaste, canComplete, insertCapturedText, showPasteUnavailable } =
    useNativeChatPasteDestination(
      attachmentScopeKey,
      lifetime,
      disabled,
      insertTypedText,
      setNotice
    )

  const saveClipboardImage = useNativeChatClipboardImagePaste({
    attachmentScopeKey,
    disabled,
    resolveAttachmentOwner,
    resolvePendingImageAttachment,
    setNotice,
    canComplete,
    canPaste,
    dropImagePaste
  })

  const attachPastedImage = useCallback(
    (file: File, besideText: boolean, caretAtPaste: number): void => {
      const owner = resolveAttachmentOwner()
      if (besideText && !ownerAcceptsClipboardImage(owner)) {
        return
      }
      if (owner.kind === 'not-ready') {
        setNotice(owner.notice ?? nativeChatWorktreeNotReadyNotice())
        return
      }
      const awaitServer = besideText && owner.kind === 'runtime-session'
      const { id: pendingId, reveal } = startImageChip(owner, file, {
        deferPreview: awaitServer,
        canShow: () => ownerAcceptsClipboardImage(owner) && canPaste()
      })
      void saveClipboardImage(
        owner,
        pendingId,
        besideText,
        awaitServer ? reveal : undefined,
        file
      ).then((settled) => {
        if (settled && !besideText && canPaste()) {
          setCaret(caretAtPaste)
        }
      })
    },
    [canPaste, resolveAttachmentOwner, saveClipboardImage, setCaret, setNotice, startImageChip]
  )

  const handlePaste = useCallback(
    (event: ClipboardEventLike) => {
      if (event.defaultPrevented) {
        return
      }
      const copiedFilePaths = clipboardEventCopiedFilePaths(event)
      const copiesFiles = copiedFilePaths.length > 0
      const imageFile = copiesFiles ? null : clipboardEventImageFile(event)
      const hasFilesType =
        !copiesFiles && Array.from(event.clipboardData?.types ?? []).includes('Files')
      const text = copiesFiles ? '' : clipboardEventPastedText(event, imageFile !== null)
      if (!copiesFiles && !imageFile && !text && !hasFilesType) {
        return
      }
      event.preventDefault()
      if (!canPaste()) {
        showPasteUnavailable()
        return
      }
      setNotice(null)
      if (shouldDisambiguateDomPaste(copiesFiles, hasFilesType, imageFile, text)) {
        const caretAtPaste = caret
        const attachFiles =
          captureExternalPaths?.() ??
          ((paths: string[]) => attachCopiedFiles(paths, { focus: false }))
        resolveNativeClipboardDomPaste({
          maxBytes: NATIVE_CHAT_CONTEXT_PASTE_MAX_BYTES,
          text,
          imageFile,
          attachFiles,
          canComplete,
          canPaste,
          insertTypedText,
          attachImage: (file) => attachPastedImage(file, Boolean(text), caretAtPaste),
          onError: (error) => setNativeChatPasteFailure(setNotice, error)
        })
        return
      }
      const macOwner =
        copiesFiles && isMacPlatform() && clipboardEventImageFile(event)
          ? resolveAttachmentOwner()
          : null
      // Finder events may hide file names; reserve chips before native clipboard reads so all outcomes settle the same operations across removals/unmounts.
      if (macOwner && ownerAcceptsClipboardImage(macOwner)) {
        const chips = startClipboardCandidateChips(macOwner, copiedFilePaths)
        const [primary, ...extras] = chips.reserved
        if (!primary) {
          return
        }
        const continueFiles = captureCopiedFiles({ focus: false })
        void readClipboardPasteText(NATIVE_CHAT_CONTEXT_PASTE_MAX_BYTES, {
          eventFilePaths: copiedFilePaths
        }).then(
          (read) => {
            if (read.copiedFilePaths.length > 0) {
              void continueFiles(chips.transfer())
              return
            }
            extras.forEach(({ chipId }) => dropImagePaste(chipId))
            if (read.text && canPaste()) {
              insertTypedText(read.text)
            }
            chips.reveal()
            void saveClipboardImage(macOwner, primary.chipId, read.text !== '')
          },
          (error) => {
            chips.reserved.forEach(({ chipId }) => dropImagePaste(chipId))
            if (canPaste()) {
              setNativeChatPasteFailure(setNotice, error)
            }
          }
        )
        return
      }
      if (copiesFiles) {
        attachCopiedFiles(copiedFilePaths, { focus: false })
        return
      }
      if (text) {
        try {
          assertClipboardTextWithinLimit(text, { maxBytes: NATIVE_CHAT_CONTEXT_PASTE_MAX_BYTES })
          const files = imageFile ? null : pastedLocalFiles?.(text)
          if (files) {
            const attach =
              captureExternalPaths?.() ??
              ((paths: string[]) => attachCopiedFiles(paths, { focus: false }))
            void files.then((paths) => {
              if (!paths) {
                insertCapturedText(text)
              } else if (canComplete()) {
                void attach(paths)
              }
            })
            return
          }
          if (!insertTypedText(text)) {
            showPasteUnavailable()
          }
        } catch (error) {
          setNativeChatPasteFailure(setNotice, error)
        }
      }
      if (!imageFile) {
        return
      }
      attachPastedImage(imageFile, Boolean(text), caret)
    },
    [
      attachCopiedFiles,
      attachPastedImage,
      canComplete,
      canPaste,
      captureCopiedFiles,
      captureExternalPaths,
      caret,
      dropImagePaste,
      insertCapturedText,
      insertTypedText,
      pastedLocalFiles,
      showPasteUnavailable,
      resolveAttachmentOwner,
      startClipboardCandidateChips,
      saveClipboardImage,
      setNotice
    ]
  )

  const pasteFromClipboard = useCallback(() => {
    if (!canPaste()) {
      showPasteUnavailable()
      return
    }
    setNotice(null)
    const insertText = insertCapturedText
    const attachFiles =
      captureExternalPaths?.() ?? ((paths: string[]) => attachCopiedFiles(paths, { focus: false }))
    const owner = resolveAttachmentOwner()
    const pastedFiles = (text: string): Promise<string[] | null> | null =>
      pastedLocalFiles?.(text) ?? null
    void (async () => {
      // Desktop answers from the same snapshot; a browser read can prompt, so remote web probes beside text only after typing it.
      const probeBesideText = ownerAcceptsClipboardImage(owner) && !isRemoteWebClientLocation()
      const read = await readClipboardPasteText(NATIVE_CHAT_CONTEXT_PASTE_MAX_BYTES, {
        imageProbe: probeBesideText ? 'always' : 'without-text'
      }).catch((error) => {
        if (canPaste()) {
          setNativeChatPasteFailure(setNotice, error)
        }
        return null
      })
      const paths = read?.copiedFilePaths.length
        ? read.copiedFilePaths
        : read?.text
          ? await pastedFiles(read.text)
          : null
      if (paths) {
        if (canComplete()) {
          void attachFiles(paths)
        }
        return
      }
      // Text belongs to the editor even when the attachment host is unavailable.
      insertText(read?.text ?? '')
      if (!ownerAcceptsClipboardImage(owner)) {
        if (read?.hasImage && canPaste()) {
          setNotice(
            owner.kind === 'remote'
              ? nativeChatLocalAttachmentUnsupportedNotice()
              : (owner.notice ?? nativeChatWorktreeNotReadyNotice())
          )
        }
        return
      }
      const hasImage = await clipboardPasteHasImage(read, (error) => {
        if (canPaste()) {
          setNativeChatPasteFailure(setNotice, error)
        }
      })
      if (!hasImage || !canComplete()) {
        return
      }
      // Ownership starts before saving; a thumbnail only supplies its preview.
      const { id: pendingId, reveal } = startClipboardImageChip(owner)
      reveal()
      await saveClipboardImage(owner, pendingId, Boolean(read?.text))
    })()
  }, [
    attachCopiedFiles,
    captureExternalPaths,
    pastedLocalFiles,
    insertCapturedText,
    canComplete,
    canPaste,
    startClipboardImageChip,
    saveClipboardImage,
    showPasteUnavailable,
    resolveAttachmentOwner,
    setNotice
  ])

  return { handlePaste, pasteFromClipboard, startImageChip, saveClipboardImage, canPaste }
}
