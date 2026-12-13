// Shared multi-image attachment state & intake handlers (picker, paste, drag-drop) for People DM & Group composers.
import { useCallback, useRef, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import type { ChatImageAttachment } from '../../../../../shared/conversations/chat-attachments'
import {
  extractImageFilesFromClipboard,
  extractImageFilesFromList,
  prepareChatImageAttachments
} from './chat-image-attachments'

export function useChatComposerImages({ disabled = false }: { disabled?: boolean } = {}) {
  const t = useTranslate()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [images, setImages] = useState<ChatImageAttachment[]>([])
  const [notice, setNotice] = useState<string | null>(null)
  const [isDraggingImages, setIsDraggingImages] = useState(false)
  const imagesRef = useRef(images)
  imagesRef.current = images

  const addImageFiles = useCallback(
    async (files: readonly File[]) => {
      if (disabled || files.length === 0) {
        return
      }
      const result = await prepareChatImageAttachments(files, imagesRef.current)
      if (result.added.length > 0) {
        setImages((prev) => {
          const next = [...prev, ...result.added]
          imagesRef.current = next
          return next
        })
      }
      if (result.skippedTooMany) {
        setNotice(t('people.chat.tooManyImages', 'You can attach up to 10 images per message.'))
      } else if (result.skippedTooLarge) {
        setNotice(
          t(
            'people.chat.imageTooLarge',
            'Some images were skipped because they exceeded the size limit.'
          )
        )
      } else {
        setNotice(null)
      }
    },
    [disabled, t]
  )

  const openImagePicker = useCallback(() => {
    if (!disabled) {
      fileInputRef.current?.click()
    }
  }, [disabled])

  const handleFileInputChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const picked = extractImageFilesFromList(event.currentTarget.files)
      event.currentTarget.value = ''
      if (picked.length > 0) {
        void addImageFiles(picked)
      }
    },
    [addImageFiles]
  )

  const handlePasteCapture = useCallback(
    (event: React.ClipboardEvent) => {
      if (disabled) {
        return
      }
      const pasted = extractImageFilesFromClipboard(event.clipboardData)
      if (pasted.length > 0) {
        event.preventDefault()
        void addImageFiles(pasted)
      }
    },
    [addImageFiles, disabled]
  )

  const handleDragOver = useCallback(
    (event: React.DragEvent) => {
      if (disabled) {
        return
      }
      if (Array.from(event.dataTransfer.types ?? []).includes('Files')) {
        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
        setIsDraggingImages(true)
      }
    },
    [disabled]
  )

  const handleDragLeave = useCallback((event: React.DragEvent) => {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) {
      return
    }
    setIsDraggingImages(false)
  }, [])

  const handleDrop = useCallback(
    (event: React.DragEvent) => {
      setIsDraggingImages(false)
      if (disabled) {
        return
      }
      const dropped = extractImageFilesFromList(event.dataTransfer.files)
      if (dropped.length > 0) {
        event.preventDefault()
        void addImageFiles(dropped)
      }
    },
    [addImageFiles, disabled]
  )

  const removeImage = useCallback((id: string) => {
    setImages((prev) => {
      const next = prev.filter((item) => item.id !== id)
      imagesRef.current = next
      return next
    })
    setNotice(null)
  }, [])

  const clearImages = useCallback(() => {
    imagesRef.current = []
    setImages([])
    setNotice(null)
  }, [])

  return {
    fileInputRef,
    images,
    notice,
    isDraggingImages,
    addImageFiles,
    openImagePicker,
    handleFileInputChange,
    handlePasteCapture,
    handleDragOver,
    handleDragLeave,
    handleDrop,
    removeImage,
    clearImages
  }
}
