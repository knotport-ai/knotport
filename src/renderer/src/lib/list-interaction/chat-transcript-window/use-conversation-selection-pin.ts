// Protects active multi-message text selections from unmounting during virtualized scroll.
import { useEffect, useState } from 'react'

export const MAX_PINNED_SELECTION_ROWS = 400
const EMPTY_PINS: readonly number[] = []

function messageIdOfNode(node: Node | null, root: HTMLElement): string | null {
  const el = node instanceof Element ? node : (node?.parentElement ?? null)
  if (!el || !root.contains(el)) {
    return null
  }
  return (
    el
      .closest<HTMLElement>('[data-native-chat-message-id]')
      ?.getAttribute('data-native-chat-message-id') ?? null
  )
}

export function useConversationSelectionPin(
  scrollRef: React.RefObject<HTMLDivElement | null>,
  slotIndexByMessageId: ReadonlyMap<string, number>,
  enabled: boolean
): {
  selectionPinned: readonly number[]
  suspendVirtualization: boolean
  hasActiveSelection: boolean
} {
  const [state, setState] = useState<{
    selectionPinned: readonly number[]
    suspendVirtualization: boolean
    hasActiveSelection: boolean
  }>({
    selectionPinned: EMPTY_PINS,
    suspendVirtualization: false,
    hasActiveSelection: false
  })

  useEffect(() => {
    if (!enabled || typeof document === 'undefined') {
      return
    }
    const onSelectionChange = (): void => {
      const root = scrollRef.current
      const selection = document.getSelection()
      if (!root || !selection || selection.isCollapsed) {
        setState((prev) =>
          prev.hasActiveSelection || prev.suspendVirtualization || prev.selectionPinned.length > 0
            ? {
                selectionPinned: EMPTY_PINS,
                suspendVirtualization: false,
                hasActiveSelection: false
              }
            : prev
        )
        return
      }
      const anchorId = messageIdOfNode(selection.anchorNode, root)
      const focusId = messageIdOfNode(selection.focusNode, root)
      if (!anchorId && !focusId) {
        setState((prev) =>
          prev.hasActiveSelection
            ? {
                selectionPinned: EMPTY_PINS,
                suspendVirtualization: false,
                hasActiveSelection: false
              }
            : prev
        )
        return
      }
      const aIdx = anchorId ? slotIndexByMessageId.get(anchorId) : undefined
      const fIdx = focusId ? slotIndexByMessageId.get(focusId) : undefined
      const first = aIdx ?? fIdx
      const last = fIdx ?? aIdx
      if (first === undefined || last === undefined) {
        setState({
          selectionPinned: EMPTY_PINS,
          suspendVirtualization: false,
          hasActiveSelection: true
        })
        return
      }
      const lo = Math.min(first, last)
      const hi = Math.max(first, last)
      if (hi - lo > MAX_PINNED_SELECTION_ROWS) {
        setState({
          selectionPinned: EMPTY_PINS,
          suspendVirtualization: true,
          hasActiveSelection: true
        })
        return
      }
      const pins: number[] = []
      for (let i = lo; i <= hi; i += 1) {
        pins.push(i)
      }
      setState({ selectionPinned: pins, suspendVirtualization: false, hasActiveSelection: true })
    }
    document.addEventListener('selectionchange', onSelectionChange)
    return () => document.removeEventListener('selectionchange', onSelectionChange)
  }, [enabled, scrollRef, slotIndexByMessageId])

  return state
}
