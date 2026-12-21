// Staged multi-image & document attachment state, Finder paste/drop intake, and private file
// dispatch helper for the 1:1 Private Mode composer.
import { useCallback, useState, type RefObject } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import type { ChatImageAttachment } from '../../../../../shared/conversations/chat-attachments'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import {
  readLocalPathAsFile,
  type DroppedChatFile
} from '../../conversations/files/chat-file-intake'
import { useChatClipboardFilePaste } from '../../conversations/files/use-chat-clipboard-file-paste'
import { useChatPaneFileDrop } from '../../conversations/files/use-chat-pane-file-drop'
import { encodeChatImageFile, isImageFile } from '../composer/chat-image-attachments'
import { dispatchPrivateModeFileUpload } from './private-mode-file-send'
import type { PrivateModeClient } from './private-mode-rpc'
import {
  MAX_RELAY_FILE_BYTES,
  type PrivateFileAttachmentItem,
  type PrivatePeerStatus
} from './private-mode-types'

const MAX_PRIVATE_STAGED_FILES = 10

export type StagedPrivateImage = {
  attachment: ChatImageAttachment
  file: File
}

export type StagedPrivateFile = {
  id: string
  name: string
  file: File
}

export function usePrivateModeStagedImages(args: {
  peerEndpointId: string
  status: PrivatePeerStatus
  client: PrivateModeClient
  keyChanged: boolean
  intakeDisabled?: boolean
  paneRootRef: RefObject<HTMLElement | null>
  setFiles: React.Dispatch<React.SetStateAction<PrivateFileAttachmentItem[]>>
  onStatusChange?: (next: PrivatePeerStatus) => void
  onAfterStage?: () => void
}) {
  const {
    peerEndpointId,
    status,
    client,
    keyChanged,
    intakeDisabled = false,
    paneRootRef,
    setFiles,
    onStatusChange,
    onAfterStage
  } = args
  const t = useTranslate()
  const [stagedImages, setStagedImages] = useState<StagedPrivateImage[]>([])
  const [stagedFiles, setStagedFiles] = useState<StagedPrivateFile[]>([])
  const [notice, setNotice] = useState<string | null>(null)

  const isDirect =
    status.activeTransport === 'direct_lan' || status.activeTransport === 'direct_wan'

  const handleFilesSelected = useCallback(
    async (pickedFiles: readonly File[], skippedDirectories = 0) => {
      if (keyChanged || (pickedFiles.length === 0 && skippedDirectories === 0)) {
        return
      }
      setNotice(null)
      let skippedTooMany = false
      let rejectedTooLarge = false
      const nextImages: StagedPrivateImage[] = []
      const nextDocs: StagedPrivateFile[] = []

      for (const file of pickedFiles) {
        if (isImageFile(file)) {
          const encoded = await encodeChatImageFile(file).catch(() => null)
          if (encoded) {
            nextImages.push({ attachment: encoded, file })
            continue
          }
        }
        if (file.size > MAX_RELAY_FILE_BYTES && !isDirect) {
          rejectedTooLarge = true
          await dispatchPrivateModeFileUpload({
            file,
            peerEndpointId,
            status,
            client,
            setFiles,
            onStatusChange
          })
          continue
        }
        nextDocs.push({
          id: createNonSecureContextUuid(),
          name: file.name || 'file',
          file
        })
      }

      if (nextImages.length > 0) {
        setStagedImages((prev) => [...prev, ...nextImages])
      }
      if (nextDocs.length > 0) {
        setStagedFiles((prev) => {
          const remaining = Math.max(0, MAX_PRIVATE_STAGED_FILES - prev.length)
          if (nextDocs.length > remaining) {
            skippedTooMany = true
          }
          return [...prev, ...nextDocs.slice(0, remaining)]
        })
      }

      if (skippedDirectories > 0) {
        setNotice(
          t(
            'conversations.files.foldersNotSupported',
            'Folders cannot be attached — drop or paste individual files instead.'
          )
        )
      } else if (skippedTooMany) {
        setNotice(
          t('collaboration.files.tooMany', 'You can attach up to {{max}} files per message.', {
            max: MAX_PRIVATE_STAGED_FILES
          })
        )
      } else if (rejectedTooLarge) {
        setNotice(
          t(
            'people.privateMode.fileTooLargeNotice',
            'Files over 100 MiB require a direct peer-to-peer connection.'
          )
        )
      }
      onAfterStage?.()
    },
    [
      client,
      isDirect,
      keyChanged,
      onAfterStage,
      onStatusChange,
      peerEndpointId,
      setFiles,
      status,
      t
    ]
  )

  const handleDroppedEntries = useCallback(
    async (entries: readonly DroppedChatFile[], skippedDirectories = 0) => {
      if (keyChanged) {
        return
      }
      await handleFilesSelected(
        entries.map((entry) => entry.file),
        skippedDirectories
      )
    },
    [handleFilesSelected, keyChanged]
  )

  const handlePathsSelected = useCallback(
    async (paths: readonly string[]) => {
      if (keyChanged || paths.length === 0) {
        return
      }
      setNotice(null)
      const files: File[] = []
      let skippedDirectories = 0
      let skippedTooLarge = false
      let failed = false
      const maxReadBytes = isDirect ? 500 * 1024 * 1024 : MAX_RELAY_FILE_BYTES

      for (const filePath of paths) {
        const read = await readLocalPathAsFile(filePath, maxReadBytes)
        if (read.kind === 'file') {
          files.push(read.file)
        } else if (read.kind === 'directory') {
          skippedDirectories += 1
        } else if (read.kind === 'too-large') {
          skippedTooLarge = true
        } else {
          failed = true
        }
      }

      if (files.length > 0 || skippedDirectories > 0) {
        await handleFilesSelected(files, skippedDirectories)
      }
      if (skippedTooLarge) {
        setNotice(
          t(
            'people.privateMode.fileTooLargeNotice',
            'Files over 100 MiB require a direct peer-to-peer connection.'
          )
        )
      } else if (failed && skippedDirectories === 0) {
        setNotice(t('conversations.files.attachReadFailed', 'Some files could not be attached.'))
      }
    },
    [handleFilesSelected, isDirect, keyChanged, t]
  )

  const removeStagedImage = useCallback((id: string) => {
    setStagedImages((prev) => prev.filter((entry) => entry.attachment.id !== id))
    setNotice(null)
  }, [])

  const removeStagedFile = useCallback((id: string) => {
    setStagedFiles((prev) => prev.filter((entry) => entry.id !== id))
    setNotice(null)
  }, [])

  const flushStagedImages = useCallback(
    async (images: readonly StagedPrivateImage[], docs: readonly StagedPrivateFile[] = []) => {
      if (images.length === 0 && docs.length === 0) {
        return
      }
      setStagedImages([])
      setStagedFiles([])
      setNotice(null)
      for (const item of images) {
        await dispatchPrivateModeFileUpload({
          file: item.file,
          peerEndpointId,
          status,
          client,
          setFiles,
          onStatusChange,
          previewDataUrl: item.attachment.dataUrl
        })
      }
      for (const item of docs) {
        await dispatchPrivateModeFileUpload({
          file: item.file,
          peerEndpointId,
          status,
          client,
          setFiles,
          onStatusChange
        })
      }
    },
    [client, onStatusChange, peerEndpointId, setFiles, status]
  )

  const paneDrop = useChatPaneFileDrop({
    disabled: keyChanged || intakeDisabled,
    onDropFiles: (entries, skippedDirectories) => {
      void handleDroppedEntries(entries, skippedDirectories)
    }
  })

  const handlePasteCapture = useChatClipboardFilePaste({
    disabled: keyChanged || intakeDisabled,
    paneRootRef,
    onPaths: handlePathsSelected,
    onFiles: handleFilesSelected
  })

  return {
    stagedImages,
    stagedFiles,
    notice,
    isDragActive: paneDrop.isDragActive,
    paneDropProps: paneDrop.paneDropProps,
    handlePasteCapture,
    handleFilesSelected,
    removeStagedImage,
    removeStagedFile,
    flushStagedImages
  }
}
