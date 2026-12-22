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

    if (itemUid && args.watchItemOwnerResponse) {
      cleanups.push(
        args.watchItemOwnerResponse({
          itemUid,
          afterEventId: args.questionEventId ?? null,
          onResponse: (event) => {
            const response = args.parseItemReply(event)
            if (response) {
              finish({ kind: 'response', response })
            }
          }
        })
      )
    }
  })
}
