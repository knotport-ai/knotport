// Staged multi-image attachment state & private file dispatch helper for 1:1 Private Mode composer.
import { useCallback, useState } from 'react'
import type { ChatImageAttachment } from '../../../../../shared/conversations/chat-attachments'
import { encodeChatImageFile, isImageFile } from '../composer/chat-image-attachments'
import { dispatchPrivateModeFileUpload } from './private-mode-file-send'
import type { PrivateModeClient } from './private-mode-rpc'
import type { PrivateFileAttachmentItem, PrivatePeerStatus } from './private-mode-types'

export type StagedPrivateImage = {
  attachment: ChatImageAttachment
  file: File
}

export function usePrivateModeStagedImages(args: {
  peerEndpointId: string
  status: PrivatePeerStatus
  client: PrivateModeClient
  keyChanged: boolean
  setFiles: React.Dispatch<React.SetStateAction<PrivateFileAttachmentItem[]>>
  onStatusChange?: (next: PrivatePeerStatus) => void
}) {
  const { peerEndpointId, status, client, keyChanged, setFiles, onStatusChange } = args
  const [stagedImages, setStagedImages] = useState<StagedPrivateImage[]>([])

  const handleFilesSelected = useCallback(
    async (pickedFiles: readonly File[]) => {
      if (keyChanged || pickedFiles.length === 0) {
        return
      }
      for (const file of pickedFiles) {
        if (isImageFile(file)) {
          const encoded = await encodeChatImageFile(file).catch(() => null)
          if (encoded) {
            setStagedImages((prev) => [...prev, { attachment: encoded, file }])
            continue
          }
        }
        await dispatchPrivateModeFileUpload({
          file,
          peerEndpointId,
          status,
          client,
          setFiles,
          onStatusChange
        })
      }
    },
    [client, keyChanged, onStatusChange, peerEndpointId, setFiles, status]
  )

  const removeStagedImage = useCallback((id: string) => {
    setStagedImages((prev) => prev.filter((entry) => entry.attachment.id !== id))
  }, [])

  const flushStagedImages = useCallback(
    async (items: readonly StagedPrivateImage[]) => {
      if (items.length === 0) {
        return
      }
      setStagedImages([])
      for (const item of items) {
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
    },
    [client, onStatusChange, peerEndpointId, setFiles, status]
  )

  return {
    stagedImages,
    handleFilesSelected,
    removeStagedImage,
    flushStagedImages
  }
}
