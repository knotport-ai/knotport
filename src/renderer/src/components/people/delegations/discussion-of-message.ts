// Finds the discussion a transcript message opened, so the message is drawn as its card.
import { useMemo } from 'react'
import type { MessageView } from '../../../../../shared/conversations/chat-view'
import type { DelegationView } from '../../../../../shared/conversations/delegation-wire'

/** Only a delegation message opens one; a reply that merely names a delegation never becomes a card. */
export function buildDiscussionLookup(
  delegations: readonly DelegationView[]
): (message: MessageView) => DelegationView | null {
  const byId = new Map<string, DelegationView>()
  const byOrigin = new Map<string, DelegationView>()
  for (const delegation of delegations) {
    if (delegation.discussion && delegation.fromBotId && delegation.toBotId) {
      byId.set(delegation.id, delegation)
      byOrigin.set(delegation.originMessageId, delegation)
    }
  }
  return (message) => {
    if (message.kind !== 'delegation') {
      return null
    }
    const byMessage = message.serverId ? byOrigin.get(message.serverId) : undefined
    const id = message.metadata?.delegation_id
    return byMessage ?? (typeof id === 'string' ? byId.get(id) : undefined) ?? null
  }
}

export function useDiscussionLookup(
  delegations: readonly DelegationView[]
): (message: MessageView) => DelegationView | null {
  return useMemo(() => buildDiscussionLookup(delegations), [delegations])
}
