// Trims loaded older history pages after continuous bottom follow with no active selection, Find, or edit.
import { useEffect } from 'react'

export const CONVERSATION_RETURN_TO_END_TRIM_MS = 10_000

export function useConversationReturnToEndTrim({
  hasOlderLoaded,
  stickToBottom,
  findOpen,
  selectionMode,
  hasActiveEdit,
  onTrim,
  delayMs = CONVERSATION_RETURN_TO_END_TRIM_MS
}: {
  hasOlderLoaded: boolean
  stickToBottom: boolean
  findOpen: boolean
  selectionMode: boolean
  hasActiveEdit: boolean
  onTrim: () => void
  delayMs?: number
}): void {
  useEffect(() => {
    if (!hasOlderLoaded || !stickToBottom || findOpen || selectionMode || hasActiveEdit) {
      return
    }
    const timer = window.setTimeout(() => {
      const sel = typeof document !== 'undefined' ? document.getSelection() : null
      if (sel && !sel.isCollapsed) {
        return
      }
      onTrim()
    }, delayMs)
    return () => {
      window.clearTimeout(timer)
    }
  }, [delayMs, findOpen, hasActiveEdit, hasOlderLoaded, onTrim, selectionMode, stickToBottom])
}
