import type { NativeChatComposerImageAttachment } from './native-chat-image-attachment'

export type CapturedAttachment = { path: string; connectionId?: string; file?: true }
export const submittedChips = new Map<string, (result: CapturedAttachment | null) => void>()

/** Transfer pending chips to an admitted send while keeping their original intake owner. */
export function capturePendingAttachments(
  ids: readonly string[],
  pending: readonly NativeChatComposerImageAttachment[],
  notify: () => void
) {
  const resolved = new Map<string, CapturedAttachment | null>()
  const results = ids.map(
    (id) =>
      new Promise<CapturedAttachment | null>((resolve) => {
        if (!pending.some((chip) => chip.id === id && chip.pending)) {
          resolve(null)
          return
        }
        submittedChips.set(id, (result) => {
          resolved.set(id, result)
          resolve(result)
        })
      })
  )
  notify()
  return {
    results: Promise.all(results),
    resolved,
    release: () => {
      for (const id of ids) {
        const resolve = submittedChips.get(id)
        submittedChips.delete(id)
        resolve?.(null)
      }
      notify()
    }
  }
}

const visiblePending = new Map<
  string,
  {
    source: readonly NativeChatComposerImageAttachment[]
    shown: readonly NativeChatComposerImageAttachment[]
  }
>()

export function visiblePendingAttachments(
  scopeKey: string,
  source: readonly NativeChatComposerImageAttachment[]
) {
  if (submittedChips.size === 0) {
    visiblePending.clear()
    return source
  }
  const shown = source.filter(({ id }) => !submittedChips.has(id))
  if (shown.length === source.length) {
    visiblePending.delete(scopeKey)
    return source
  }
  const cached = visiblePending.get(scopeKey)
  if (
    cached?.source === source &&
    shown.every((chip, index) => chip === cached.shown[index]) &&
    shown.length === cached.shown.length
  ) {
    return cached.shown
  }
  visiblePending.set(scopeKey, { source, shown })
  return shown
}

export function settleDroppedPendingAttachments(active: ReadonlyMap<string, string>): void {
  for (const [id, resolve] of submittedChips) {
    if (!active.has(id)) {
      submittedChips.delete(id)
      resolve(null)
    }
  }
}
