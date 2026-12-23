// Reads a chat's memory for one turn from this computer's run records and the stored chat.
import type { ClaimedAgentRunSnapshot } from '../../../shared/conversations/agent-run-wire'
import type { AccountId } from '../../../shared/conversations/people'
import type { SharedChatTurnContext } from '../../../shared/conversations/shared-chat-context-contract'
import type { ChatService } from '../../people/chat/chat-service'
import type { SharedRunLedger } from '../../runtime/orchestration/db/shared-bot-runs/shared-bot-run-store'
import { readConversationParticipants } from './conversation-participants'
import { desktopHistoryReader } from './desktop-trigger-bursts'
import {
  readSharedChatMemory,
  SHARED_CHAT_MEMORY_MAX_TURNS,
  type SharedChatMemoryTurn
} from './shared-chat-memory'

export async function readDesktopSharedChatMemory(args: {
  chat: ChatService
  db: Pick<SharedRunLedger, 'answeredSharedBotTurns'>
  claimed: ClaimedAgentRunSnapshot
  context: SharedChatTurnContext
  /** The oldest message the turn already quotes. */
  beforeSequence: number
  resolveAccountName?: (accountId: AccountId) => string | null
}): Promise<SharedChatMemoryTurn[]> {
  const { chat, db, claimed, context } = args
  const snapshot = chat.snapshot()
  // A record kept for one signed-in person is never read for another.
  if (snapshot.status !== 'ready' || snapshot.accountId !== claimed.owner_account_id) {
    return []
  }
  const turns = db.answeredSharedBotTurns(
    {
      ownerAccountId: claimed.owner_account_id,
      conversationId: claimed.conversation_id,
      botId: claimed.bot_id
    },
    args.beforeSequence,
    SHARED_CHAT_MEMORY_MAX_TURNS
  )
  if (turns.length === 0) {
    return []
  }
  const group = snapshot.groups?.find(({ id }) => id === claimed.conversation_id)
  const direct = group
    ? undefined
    : Object.values(snapshot.conversationsByPeer).find(
        (conversation) => conversation?.id === claimed.conversation_id
      )
  const isOwner = claimed.requester_account_id === claimed.owner_account_id
  const requester = group?.members.find(
    ({ accountId }) => accountId === claimed.requester_account_id
  )
  return readSharedChatMemory({
    turns,
    viewer: isOwner
      ? { visibleFromSequence: 0, visibleFrom: null }
      : {
          visibleFromSequence: context.source === 'contract' ? context.visibleFromSequence : 0,
          visibleFrom: context.source === 'contract' ? null : (requester?.joinedAt ?? null)
        },
    participants: readConversationParticipants({
      snapshot,
      group,
      direct,
      selfBotId: claimed.bot_id,
      resolveAccountName: args.resolveAccountName
    }),
    readPage: desktopHistoryReader(chat, claimed.conversation_id)
  })
}
