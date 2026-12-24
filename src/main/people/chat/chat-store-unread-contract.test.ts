import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import contract from '../../../shared/unread/unread-contract.json'
import type { MessageSnapshot } from '../../../shared/conversations/chat-wire'
import { BotIdSchema } from '../../../shared/conversations/chat-view'
import { isMutedUntil, unreadRowMark } from '../../../shared/unread/unread-contract'
import SyncDatabase from '../../sqlite/sync-database'
import { ChatStore, chatStoreDatabasePath } from './chat-store'
import { AVA, BEN, CONV_ID, makeConversation, makeServerMessage } from './chat-store-test-fixtures'

type Case = (typeof contract.conversationCases)[number]
type Message = Case['input']['messages'][number] & {
  deleted?: boolean
  discussionTurn?: boolean
  blocked?: boolean
}

const FOREVER = '9999-12-31T23:59:59Z'

function snapshotOf(message: Message): MessageSnapshot {
  const { sequence, sender, kind } = message
  const bot = sender === 'bot' || sender === 'ownBot'
  return {
    ...makeServerMessage(sequence, sender === 'self' || sender === 'ownBot' ? AVA : BEN, 'Hello'),
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the fixture lists only kinds the service writes.
    kind: kind as MessageSnapshot['kind'],
    sender_kind: bot ? 'bot' : sender === 'system' ? 'system' : 'person',
    ...(bot ? { sender_bot_id: BotIdSchema.parse('bot_fixture') } : {}),
    ...(message.discussionTurn ? { metadata: { discussion_id: 'discussion' } } : {}),
    ...(message.deleted ? { version: 2, deleted_at: '2026-12-07T23:00:00Z' } : {})
  }
}

it.each(contract.conversationCases)('counts a conversation: $name', ({ input, expected }) => {
  const store = new ChatStore(AVA, ':memory:')
  try {
    const conversation = makeConversation({
      latestSeq: input.latestSequence,
      avaRead: input.readSequence
    })
    store.upsertConversation({
      ...conversation,
      preferences: {
        ...conversation.preferences,
        marked_unread_at: input.markedUnread ? conversation.created_at : null,
        muted_until: input.muted ? FOREVER : null
      }
    })
    // The server sends no message of someone the viewer blocked.
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the fixture's messages are of this shape; JSON widens their literals.
    const messages = (input.messages as Message[]).filter((message) => !message.blocked)
    store.applyHistoryPage(CONV_ID, messages.map(snapshotOf), input.notLoaded > 0, null)
    const view = store.getConversationView(CONV_ID)!
    expect(
      unreadRowMark({
        unread: view.unreadCount,
        muted: isMutedUntil(view.mutedUntil, Date.now()),
        listed: input.listed
      })
    ).toEqual(expected)
  } finally {
    store.close()
  }
})

it.each(contract.readCursorCases)('moves the read position: $name', ({ reads, expected }) => {
  const store = new ChatStore(AVA, ':memory:')
  try {
    store.upsertConversation(makeConversation({ latestSeq: 50 }))
    for (const sequence of reads) {
      store.advanceLocalReadSequence(CONV_ID, sequence)
    }
    expect(store.getConversationView(CONV_ID)?.readSequence).toBe(expected)
  } finally {
    store.close()
  }
})

it('upgrades a version 9 store and keeps its chats', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'knotport-marked-unread-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const path = chatStoreDatabasePath(dir, AVA)
  const created = await ChatStore.open(AVA, path)
  created.upsertConversation(makeConversation())
  created.close()
  const old = new SyncDatabase(path)
  old.exec('ALTER TABLE conversation DROP COLUMN marked_unread_at')
  old.pragma('user_version = 9')
  old.close()

  const store = await ChatStore.open(AVA, path)
  onTestFinished(() => store.close())
  expect(store.getConversationView(CONV_ID)?.unreadCount).toBe(0)
  const conversation = makeConversation()
  store.upsertConversation({
    ...conversation,
    preferences: {
      ...conversation.preferences,
      version: conversation.preferences.version + 1,
      marked_unread_at: conversation.created_at
    }
  })
  expect(store.getConversationView(CONV_ID)?.unreadCount).toBe(1)
})
