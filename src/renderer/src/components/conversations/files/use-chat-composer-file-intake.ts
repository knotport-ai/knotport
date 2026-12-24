// Unified file picking, paste (Cmd+V menu & DOM paste) and full-pane drag-and-drop controller for
// People DM and Unified Group composers. Routes images to inline thumbnails and all other files
// (.md, .pdf, .zip, .csv, .txt, code, etc.) to collaboration staged document chips.
import { useCallback, useState, type RefObject } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import {
  getElectronFilePath,
  isImageFilePath,
  readLocalPathAsFile,
  splitDroppedEntriesByImage,
  type DroppedChatFile
} from './chat-file-intake'
import { useChatClipboardFilePaste } from './use-chat-clipboard-file-paste'
import { useChatPaneFileDrop } from './use-chat-pane-file-drop'
import type { ChatDocuments } from './use-chat-documents'
import type { useChatComposerImages } from '../../people/composer/use-chat-composer-images'

const MAX_PASTE_IMAGE_READ_BYTES = 25 * 1024 * 1024

export function useChatComposerFileIntake({
  disabled,
  paneRootRef,
  composerImages,
  documents,
  focusInput
}: {
  disabled: boolean
  paneRootRef: RefObject<HTMLElement | null>
  composerImages: ReturnType<typeof useChatComposerImages>
  documents: ChatDocuments
  focusInput: () => void
}) {
  const t = useTranslate()
  const [intakeNotice, setIntakeNotice] = useState<string | null>(null)

  const stageLocalPaths = useCallback(
    async (paths: readonly string[]) => {
      if (disabled || paths.length === 0) {
        return
      }
      setIntakeNotice(null)
      const imagePaths: string[] = []
      const documentPaths: string[] = []
      for (const filePath of paths) {
        if (isImageFilePath(filePath)) {
          imagePaths.push(filePath)
        } else {
          documentPaths.push(filePath)
        }
      }

      const loadedImageFiles: File[] = []
      let skippedDirectories = 0
      let skippedTooLarge = false
      let unreadable = false

      for (const imagePath of imagePaths) {
        const read = await readLocalPathAsFile(imagePath, MAX_PASTE_IMAGE_READ_BYTES)
        if (read.kind === 'file') {
          loadedImageFiles.push(read.file)
        } else if (read.kind === 'directory') {
          skippedDirectories += 1
        } else if (read.kind === 'too-large') {
          skippedTooLarge = true
        } else {
          // If chunk read is unavailable, fall back to staging the path as a document.
          documentPaths.push(imagePath)
        }
      }

      if (loadedImageFiles.length > 0) {
        await composerImages.addImageFiles(loadedImageFiles)
      }
      if (documentPaths.length > 0) {
        const outcome = await documents.stagePaths(documentPaths)
        skippedDirectories += outcome.skippedDirectories
        if (outcome.skippedTooLarge) {
          skippedTooLarge = true
        }
        if (outcome.failed && !outcome.notice) {
          unreadable = true
        }
      }

      if (skippedDirectories > 0) {
        setIntakeNotice(
          t(
            'conversations.files.foldersNotSupported',
            'Folders cannot be attached — drop or paste individual files instead.'
          )
        )
      } else if (skippedTooLarge) {
        setIntakeNotice(
          t(
            'conversations.files.fileTooLarge',
            'Some files were skipped because they exceed the 25 MB size limit.'
          )
        )
      } else if (unreadable) {
        setIntakeNotice(
          t('conversations.files.attachReadFailed', 'Some files could not be attached.')
        )
      }

      focusInput()
    },
    [composerImages, disabled, documents, focusInput, t]
  )

  const stageEntries = useCallback(
    async (entries: readonly DroppedChatFile[], initialSkippedDirectories = 0) => {
      if (disabled) {
        return
      }
      setIntakeNotice(null)
      let skippedDirectories = initialSkippedDirectories
      const { images, documents: docEntries } = splitDroppedEntriesByImage(entries)

      if (images.length > 0) {
        await composerImages.addImageFiles(images.map((entry) => entry.file))
      }
      if (docEntries.length > 0) {
        const outcome = await documents.stageEntries(docEntries)
        skippedDirectories += outcome.skippedDirectories
      }

      if (skippedDirectories > 0) {
        setIntakeNotice(
          t(
            'conversations.files.foldersNotSupported',
            'Folders cannot be attached — drop or paste individual files instead.'
          )
        )
      }
      focusInput()
    },
    [composerImages, disabled, documents, focusInput, t]
  )

  const stageFiles = useCallback(
    (files: readonly File[]) =>
      stageEntries(files.map((file) => ({ file, path: getElectronFilePath(file) }))),
    [stageEntries]
  )

  /** The composer's `+`: images become thumbnails and every other file a staged document. */
  const handleFileInputChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      // The list empties with the input, which must reset so the same file can be picked again.
      const picked = Array.from(event.currentTarget.files ?? [])
      event.currentTarget.value = ''
      if (picked.length > 0) {
        void stageFiles(picked)
      }
    },
    [stageFiles]
  )

  const handlePasteCapture = useChatClipboardFilePaste({
    disabled,
    paneRootRef,
    onPaths: stageLocalPaths,
    onFiles: stageFiles
  })

  const paneDrop = useChatPaneFileDrop({
    disabled,
    onDropFiles: (entries, skippedDirectories) => {
      void stageEntries(entries, skippedDirectories)
    }
  })

  const clearNotice = useCallback(() => setIntakeNotice(null), [])
  const notice = intakeNotice ?? documents.notice ?? composerImages.notice

  return {
    handleFileInputChange,
    handlePasteCapture,
    isDragActive: paneDrop.isDragActive,
    paneDropProps: paneDrop.paneDropProps,
    notice,
    clearNotice
  }
}
