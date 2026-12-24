import { SHARE_BY_BOT } from '../../../../shared/bots/bot-share-rpc-methods'
import type { BotChatSidebar } from '../../../../shared/bots/bot-chat-sidebar'
import { withViewerChatTabs } from '../../../../shared/bots/bot-sidebar-chat-groups'
import { BotChatSidebarRead } from '../../../../shared/rpc-contract/bots-params'
import { projectBotChatSidebar } from '../../../bots/bot-chat-sidebar-projection'
import { botShareScopeOf } from '../../../bots/team-share/bot-share-chats'
import { getActiveChatService } from '../../../people/chat/chat-service-slot'
import { defineMethod, type RpcContext } from '../core'
import { callerChatTopics } from './bots-chat-topics'
import { readBotChatTreeFor } from './bots-chat-tree'

/** Bot sessions answering in a People or Groups chat, whose own row counts those replies. */
function sharedConversationSessions(): ReadonlySet<string> {
  const snapshot = getActiveChatService()?.snapshot()
  return new Set(
    snapshot?.status === 'ready'
      ? Object.values(snapshot.botSessionIdsByConversation ?? {}).flatMap((ids) => ids ?? [])
      : []
  )
}

/** `bots.chats.sidebar`'s answer for whoever calls. */
export async function readBotChatSidebarFor(
  { botId, activeSessionIds = [] }: { botId: string; activeSessionIds?: string[] },
  context: RpcContext
): Promise<BotChatSidebar> {
  const { store, bot } = await callerChatTopics({ botId }, context)
  const [tree, topics] = await Promise.all([readBotChatTreeFor({ botId }, context), store.list()])
  // The host's pins and tabs are its owner's; a teammate's tabs here are the chats they have open.
  const teammate = botShareScopeOf(context) !== null
  return projectBotChatSidebar({
    bot,
    sharedSessionIds: teammate ? undefined : sharedConversationSessions(),
    tree: teammate
      ? { ...tree, chats: withViewerChatTabs(tree.chats, new Set(activeSessionIds)) }
      : tree,
    topics,
    pinnedChatIds: teammate ? [] : (context.runtime.getUIState().pinnedBotChatIds ?? []),
    activeSessionIds,
    now: Date.now()
  })
}

export const BOT_CHAT_SIDEBAR_METHOD = defineMethod({
  name: 'bots.chats.sidebar',
  permission: 'workspace',
  share: SHARE_BY_BOT,
  params: BotChatSidebarRead,
  handler: readBotChatSidebarFor
})
