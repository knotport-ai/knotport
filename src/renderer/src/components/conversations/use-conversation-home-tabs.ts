import { useMemo } from 'react'
import { useAppStore } from '@/store'
import {
  conversationOriginKey,
  type ConversationAssociatedTab,
  type ConversationOrigin
} from '@/store/slices/ui/conversation-associated-tabs'
import type { ConversationId } from '../../../../shared/conversations/chat-view'
import type { AccountId } from '../../../../shared/conversations/people'
import { filterConversationAssociatedTabs } from './conversation-item-scoping'

const EMPTY_ASSOCIATED_TABS: readonly ConversationAssociatedTab[] = []

/** The conversation as an origin of sub-chats, and the sub-chats that came from it. */
export function useConversationHomeTabs({
  scopeKind,
  scopeId,
  accountId,
  conversationId
}: {
  scopeKind: 'people' | 'group'
  scopeId: string
  accountId: AccountId
  conversationId?: ConversationId
}): { origin: ConversationOrigin; associatedTabs: readonly ConversationAssociatedTab[] } {
  const origin = useMemo<ConversationOrigin>(
    () => ({
      kind: scopeKind,
      accountId,
      originId: scopeId,
      conversationId: conversationId ?? null
    }),
    [accountId, conversationId, scopeId, scopeKind]
  )
  const originKey = conversationOriginKey(origin)
  const rawAssociatedTabs = useAppStore(
    (s) => s.conversationAssociatedTabsByKey[originKey] ?? EMPTY_ASSOCIATED_TABS
  )
  const associatedTabs = useMemo(
    () =>
      filterConversationAssociatedTabs(rawAssociatedTabs, {
        originKind: scopeKind,
        accountId,
        originId: scopeId,
        conversationId: conversationId ?? null
      })
        // Docs are on the Shared shelf; this list is the chats started from here.
        .filter((tab) => tab.kind !== 'document'),
    [accountId, conversationId, rawAssociatedTabs, scopeId, scopeKind]
  )
  return { origin, associatedTabs }
}
