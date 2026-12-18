import type { StructuredAgentSessionSendOutcome } from '../native-chat/session/structured/delivery/structured-agent-session-send-runtime'
import type { ConversationAssociatedTab } from '@/store/slices/ui/conversation-associated-tabs'

type PendingContext = {
  prompt: string
  sessionId: () => string | null
  discard: () => void
  sending: boolean
}

let pending: PendingContext | undefined

/** The launch may settle after navigation. Follow the active tab, never a late session alone. */
export function stageConversationContext(
  prompt: string,
  activeTab: () => ConversationAssociatedTab | undefined,
  subscribe: (listener: () => void) => () => void
): void {
  pending?.discard()
  if (!activeTab()) {
    return
  }
  const discard = () => {
    unsubscribe()
    if (pending?.discard === discard) {
      pending = undefined
    }
  }
  const unsubscribe = subscribe(() => {
    if (!activeTab()) {
      discard()
    }
  })
  pending = { prompt, sessionId: () => activeTab()?.sessionId ?? null, discard, sending: false }
}

/** A refused send leaves the background available for retry only in the original active chat. */
export function pendingConversationContext(sessionId: string) {
  const entry = pending
  if (!entry || entry.sending || entry.sessionId() !== sessionId) {
    return undefined
  }
  return {
    prompt: entry.prompt,
    submitted(outcome: Promise<StructuredAgentSessionSendOutcome>) {
      entry.sending = true
      void outcome.then((result) => {
        if (result === 'returned') {
          entry.sending = false
        } else {
          entry.discard()
        }
      })
    }
  }
}
