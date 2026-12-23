// Decides whether a burst is drawn as one bubble.
import { useCallback, useEffect, useState } from 'react'
import type { MessageView } from '../../../../../shared/conversations/chat-view'
import { BURST_UI_FOLD_MIN_MESSAGES } from '../../../../../shared/conversations/burst-group'
import { burstDebounceMs } from '../../../../../shared/conversations/burst-debounce'
import { rememberedExpansion, rememberExpansion } from './burst-fold-memory'

/** Long enough for the last bubble to land first. */
const MIN_SETTLE_MS = 600

function settleDelay(parts: readonly MessageView[]): number {
  return Math.max(MIN_SETTLE_MS, burstDebounceMs(parts.at(-1)!))
}

function isSettled(parts: readonly MessageView[]): boolean {
  return (
    parts.length >= BURST_UI_FOLD_MIN_MESSAGES &&
    Date.now() - Date.parse(parts.at(-1)!.createdAt) >= settleDelay(parts)
  )
}

export function useBurstFold(
  parts: readonly MessageView[],
  { keepOpen, opened }: { keepOpen: boolean; opened: boolean }
): { foldable: boolean; folded: boolean; setFolded: (folded: boolean) => void } {
  const burstId = parts[0]!.clientId
  const idsKey = parts.map((part) => part.clientId).join(' ')
  const lastId = parts.at(-1)!.clientId
  const foldable = parts.length >= BURST_UI_FOLD_MIN_MESSAGES
  const [settled, setSettled] = useState(() => isSettled(parts))
  const [choice, setChoice] = useState(() => rememberedExpansion(burstId))

  // A burst that has folded stays folded as it grows; until then each message starts the wait over.
  useEffect(() => {
    if (settled || !foldable) {
      return
    }
    const timer = setTimeout(() => setSettled(true), settleDelay(parts))
    return () => clearTimeout(timer)
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- a receipt on the same messages is no reason to wait again.
  }, [foldable, lastId, settled])

  const setFolded = useCallback(
    (folded: boolean) => {
      // Under every message, because a burst goes by the next one's ID once its first is deleted.
      idsKey.split(' ').forEach((id) => rememberExpansion(id, !folded))
      setChoice(!folded)
    },
    [idsKey]
  )
  // Whatever led the reader to one message inside leaves the burst open afterwards.
  if (opened && foldable && choice !== true) {
    setChoice(true)
  }
  const expanded = keepOpen || opened || (choice ?? !settled)
  return { foldable, folded: foldable && !expanded, setFolded }
}
