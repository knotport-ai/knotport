import { useMemo } from 'react'
import type { useBotChatOwner } from '../bots/use-bot-chat-identity'
import type { NativeChatStructuredViewProps } from './native-chat-view-types'
import { useBotChatTree } from '@/components/bots/use-bot-chat-tree'
import { homeChatNextActions } from '@/components/bots/home-chat/home-chat-next-actions'

export function useChatStarterActions(
  showStarterPrompts: boolean,
  chatBot: ReturnType<typeof useBotChatOwner>['bot'],
  sessionId: NativeChatStructuredViewProps['sessionId']
) {
  const emptyHome = showStarterPrompts && chatBot?.chatSessionId === sessionId ? chatBot : null
  const homeTree = useBotChatTree(emptyHome)
  return useMemo(
    () =>
      emptyHome && homeTree.state === 'ready' && !homeTree.refreshFailed
        ? homeChatNextActions(homeTree.chats, sessionId)
        : [],
    [emptyHome, homeTree, sessionId]
  )
}
