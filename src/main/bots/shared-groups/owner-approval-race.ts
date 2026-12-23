// Waits for the owner's one answer wherever it comes from first: the in-chat approval card, a reply on
// the `Needs you` Bot Item, or the run ending. Shared by every gate that holds a turn for the owner.
import type {
  NonOwnerPreExecutionResponse,
  ScopedSharedBotPendingApproval,
  SharedBotPendingApprovalRegistry
} from './shared-bot-pending-approvals'
import type {
  BotItemOwnerResponseEvent,
  SharedGroupBotItemsPort
} from './shared-group-bot-item-projector'

export type OwnerApprovalSettlement =
  | { kind: 'aborted' }
  | { kind: 'timed_out' }
  | { kind: 'response'; response: NonOwnerPreExecutionResponse }

export function raceOwnerApproval(args: {
  registry: SharedBotPendingApprovalRegistry
  entry: ScopedSharedBotPendingApproval
  signal: AbortSignal
  itemUid?: string | null
  questionEventId?: number | null
  watchItemOwnerResponse?: SharedGroupBotItemsPort['watchOwnerResponse']
  /** Null for an event that is not an answer yet. */
  parseItemReply: (event: BotItemOwnerResponseEvent) => NonOwnerPreExecutionResponse | null
  /** Runs after a reply that was no answer, before the Item is watched for the next one. */
  onUndecidedItemReply?: () => Promise<void>
  timeoutMs?: number
}): Promise<OwnerApprovalSettlement> {
  const { registry, entry, signal, itemUid } = args
  if (signal.aborted) {
    return Promise.resolve({ kind: 'aborted' })
  }
  return new Promise((resolve) => {
    let settled = false
    const cleanups: (() => void)[] = []

    const finish = (outcome: OwnerApprovalSettlement): void => {
      if (settled) {
        return
      }
      settled = true
      for (const cleanup of cleanups) {
        cleanup()
      }
      resolve(outcome)
    }

    const onAbort = (): void => finish({ kind: 'aborted' })
    signal.addEventListener('abort', onAbort, { once: true })
    cleanups.push(() => signal.removeEventListener('abort', onAbort))

    if (args.timeoutMs !== undefined) {
      const timer = setTimeout(() => finish({ kind: 'timed_out' }), args.timeoutMs)
      timer.unref?.()
      cleanups.push(() => clearTimeout(timer))
    }

    cleanups.push(
      registry.registerLocalApproval(entry, (response) => finish({ kind: 'response', response }))
    )

    // A watch reports one reply. One that is no answer leaves the owner waiting, so watch for the next.
    const watchItem = (uid: string, afterEventId: number | null): void => {
      const stop = args.watchItemOwnerResponse?.({
        itemUid: uid,
        afterEventId,
        onResponse: (event) => {
          if (settled) {
            return
          }
          const response = args.parseItemReply(event)
          if (response) {
            finish({ kind: 'response', response })
            return
          }
          stop?.()
          void Promise.resolve(args.onUndecidedItemReply?.())
            .catch((error: unknown) => console.warn('[bots] asking the owner again failed', error))
            .then(() => {
              if (!settled) {
                watchItem(uid, event.eventId ?? afterEventId)
              }
            })
        }
      })
      if (stop) {
        cleanups.push(stop)
      }
    }
    if (itemUid) {
      watchItem(itemUid, args.questionEventId ?? null)
    }
  })
}
