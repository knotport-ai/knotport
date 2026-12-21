// Flicker-free full-pane file drag-and-drop state backed by a drag-depth counter.
// Prevents Electron navigation on dragover/drop and stops propagation before the global
// unclaimed-drop cancellation guard resets dropEffect to "none".
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  extractDroppedEntries,
  hasChatFileDragTypes,
  type DroppedChatFile
} from './chat-file-intake'

export function useChatPaneFileDrop({
  disabled = false,
  onDropFiles
}: {
  disabled?: boolean
  onDropFiles: (entries: readonly DroppedChatFile[], skippedDirectories: number) => void
}) {
  const [isDragActive, setIsDragActive] = useState(false)
  const depthRef = useRef(0)

  const resetDrag = useCallback(() => {
    depthRef.current = 0
    setIsDragActive(false)
  }, [])

  useEffect(() => {
    if (disabled) {
      resetDrag()
    }
  }, [disabled, resetDrag])

  useEffect(() => {
    const clear = (): void => {
      if (depthRef.current > 0) {
        resetDrag()
      }
    }
    window.addEventListener('dragend', clear, true)
    window.addEventListener('drop', clear, true)
    window.addEventListener('blur', clear)
    return () => {
      window.removeEventListener('dragend', clear, true)
      window.removeEventListener('drop', clear, true)
      window.removeEventListener('blur', clear)
    }
  }, [resetDrag])

  const onDragEnter = useCallback(
    (event: React.DragEvent<HTMLElement>) => {
      if (!hasChatFileDragTypes(event.dataTransfer)) {
        return
      }
      event.preventDefault()
      event.stopPropagation()
      if (disabled) {
        event.dataTransfer.dropEffect = 'none'
        return
      }
      depthRef.current += 1
      event.dataTransfer.dropEffect = 'copy'
      setIsDragActive(true)
    },
    [disabled]
  )

  const onDragOver = useCallback(
    (event: React.DragEvent<HTMLElement>) => {
      if (!hasChatFileDragTypes(event.dataTransfer)) {
        return
      }
      event.preventDefault()
      event.stopPropagation()
      if (disabled) {
        event.dataTransfer.dropEffect = 'none'
        return
      }
      event.dataTransfer.dropEffect = 'copy'
      if (depthRef.current === 0) {
        depthRef.current = 1
      }
      setIsDragActive(true)
    },
    [disabled]
  )

  const onDragLeave = useCallback((event: React.DragEvent<HTMLElement>) => {
    if (!hasChatFileDragTypes(event.dataTransfer)) {
      return
    }
    depthRef.current = Math.max(0, depthRef.current - 1)
    if (depthRef.current === 0) {
      setIsDragActive(false)
    }
  }, [])

  const onDrop = useCallback(
    (event: React.DragEvent<HTMLElement>) => {
      const hasFiles =
        hasChatFileDragTypes(event.dataTransfer) ||
        (event.dataTransfer?.files?.length ?? 0) > 0 ||
        (event.dataTransfer?.items?.length ?? 0) > 0
      resetDrag()
      if (!hasFiles) {
        return
      }
      event.preventDefault()
      event.stopPropagation()
      if (disabled) {
        return
      }
      const { entries, skippedDirectories } = extractDroppedEntries(event.dataTransfer)
      if (entries.length > 0 || skippedDirectories > 0) {
        onDropFiles(entries, skippedDirectories)
      }
    },
    [disabled, onDropFiles, resetDrag]
  )

  return {
    isDragActive,
    paneDropProps: {
      onDragEnter,
      onDragOver,
      onDragLeave,
      onDrop
    }
  }
}
