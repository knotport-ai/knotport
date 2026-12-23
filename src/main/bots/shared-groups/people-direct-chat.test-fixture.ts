// A 1:1 People chat between Ava, the Bot's owner, and Ben, read from a real chat store.
import type { ChatSnapshot } from '../../../shared/conversations/chat-view'
import type { ConversationSnapshot, MessageSnapshot } from '../../../shared/conversations/chat-wire'
import type { AccountId } from '../../../shared/conversations/people'
import { ChatStore } from '../../people/chat/chat-store'
import {
  AVA,
  CONV_ID,
  makeBotMember,
  makeConversation,
  makeServerMessage
} from '../../people/chat/chat-store-test-fixtures'
import { BOT_ID, makeFakeChat } from './desktop-shared-group-bot-runner.test-fixture'

export type ChatLine = [
  sequence: number,
  sender: AccountId,
  body: string,
  metadata?: Record<string, unknown>,
  /** Who wrote it when not a person, whom it mentions, and what it answers. */
  fields?: Partial<MessageSnapshot>
]

export const messageIdAt = (sequence: number) => makeServerMessage(sequence, AVA, '').id

const FIRST_SENT_AT = Date.parse('2026-12-22T10:00:00.000Z')

/** Lines are sent a minute apart unless `secondsApart` makes them one quick run of messages. */
export function makeDirectChat(
  lines: readonly ChatLine[],
  {
    secondsApart = 60,
    moreBots = []
  }: { secondsApart?: number; moreBots?: readonly ReturnType<typeof makeBotMember>[] } = {}
) {
  const store = new ChatStore(AVA, ':memory:')
  const conversation: ConversationSnapshot = {
    ...makeConversation({ latestSeq: Math.max(0, ...lines.map(([sequence]) => sequence)) }),
    bot_members: [makeBotMember(BOT_ID, AVA, 'Research Bot', 'active'), ...moreBots]
  }
  store.upsertConversation(conversation)
  const add = (added: readonly ChatLine[]): void => {
    const messages = added.map(([sequence, sender, body, metadata, fields]): MessageSnapshot => ({
      ...makeServerMessage(sequence, sender, body),
      created_at: new Date(FIRST_SENT_AT + sequence * secondsApart * 1_000).toISOString(),
      ...(metadata ? { metadata } : {}),
      ...fields
    }))
    store.applyHistoryPage(CONV_ID, messages, false, null)
  }
  add(lines)
  const { chat, agentRuns } = makeFakeChat()
  const snapshot: ChatSnapshot = {
    status: 'ready',
    accountId: AVA,
    reachable: true,
    realtimeConnected: true,
    conversationsByPeer: store.listConversationsByPeer(),
    groups: [],
    revision: 1
  }
  Object.assign(chat, {
    snapshot: () => snapshot,
    syncNow: async () => undefined,
    history: async (...args: Parameters<ChatStore['readHistoryPage']>) => ({
      ok: true,
      value: store.readHistoryPage(...args)!.view
    })
  })
  return { chat, agentRuns, store, add }
}
