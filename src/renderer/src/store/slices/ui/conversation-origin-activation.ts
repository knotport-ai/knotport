import {
  associatedConversationPaneKey,
  flashConversationPaneRim,
  flashWorkbenchTabPaneRim
} from '@/components/terminal-pane/input/focus/focused-pane-rim-flash'
import type { ConversationId } from '../../../../../shared/conversations/chat-view'
import type { AccountId } from '../../../../../shared/conversations/people'
import type { ConversationAssociatedTab, ConversationOrigin } from './conversation-associated-tabs'
import type { UISliceGet } from './ui-slice-contract'

type ConversationOriginState = ReturnType<UISliceGet>

export function isConversationOriginActive(
  state: ConversationOriginState,
  origin: Pick<ConversationOrigin, 'kind' | 'accountId' | 'originId'>
): boolean {
  if (origin.kind === 'people') {
    return (
      state.activeView === 'contact-chat' &&
      state.activeContactChat?.accountId === origin.accountId &&
      state.activeContactChat.personId === (origin.originId as AccountId)
    )
  }
  return (
    state.activeView === 'group-chat' &&
    state.activeGroupChat?.accountId === origin.accountId &&
    state.activeGroupChat.conversationId === (origin.originId as ConversationId)
  )
}

export function openConversationOriginChat(
  state: ConversationOriginState,
  origin: Pick<ConversationOrigin, 'kind' | 'accountId' | 'originId'>
): void {
  if (origin.kind === 'people') {
    state.openContactChat({
      accountId: origin.accountId,
      personId: origin.originId as AccountId
    })
  } else {
    state.openGroupChat({
      accountId: origin.accountId,
      conversationId: origin.originId as ConversationId
    })
  }
}

export function flashConversationAssociatedTabRim(
  associatedTabId: string,
  tab: ConversationAssociatedTab | undefined
): void {
  const usesWorkbench =
    tab !== undefined &&
    tab.source !== 'file' &&
    (tab.kind !== 'agent-chat' || (tab.sessionId === null && tab.tabId !== null))
  if (usesWorkbench) {
    flashWorkbenchTabPaneRim(tab.tabId)
  } else {
    flashConversationPaneRim(associatedConversationPaneKey(associatedTabId))
  }
}
