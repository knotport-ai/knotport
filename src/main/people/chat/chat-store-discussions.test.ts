import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { AccountId } from '../../../shared/conversations/people'
import SyncDatabase from '../../sqlite/sync-database'
import { ChatStore, chatStoreDatabasePath } from './chat-store'
import {
  AVA,
  BEN,
  CONV_ID,
  makeBotDelegation,
  makeConversation,
  makeDelegationEvent,
  makeDiscussion,
  makeDiscussionTurn,
  makeServerMessage,
  makeSyncEvent
} from './chat-store-test-fixtures'

const tempDirs: string[] = []
afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function openDiscussion(viewer: AccountId): ChatStore {
  const store = new ChatStore(viewer, ':memory:')
  const delegation = makeBotDelegation({ discussion: makeDiscussion() })
  store.applySyncBatch(
    [
      makeSyncEvent(1, 'message.created', {
        message: {
          ...makeServerMessage(1, AVA, delegation.subject),
          kind: 'delegation',
          sender_kind: 'bot',
          sender_bot_id: delegation.from_bot_id,
          metadata: {
            delegation_id: delegation.delegation_id,
            discussion_thread_id: delegation.discussion?.thread_id
          }
        },
        conversation: makeConversation({ latestSeq: 1 })
      }),
      makeSyncEvent(2, 'delegation.created', { delegation, event: makeDelegationEvent(delegation) })
    ],
    'v2.cursor.2',
    2
  )
  return store
}

function postTurns(store: ChatStore, count: number): void {
  for (let turn = 1; turn <= count; turn += 1) {
    store.applySyncBatch(
      [
        makeSyncEvent(1 + turn * 2, 'message.created', {
          message: makeDiscussionTurn(turn),
          conversation: makeConversation({ latestSeq: turn + 1 })
        }),
        makeSyncEvent(2 + turn * 2, 'discussion.updated', {
          delegation: makeBotDelegation({
            state: 'accepted',
            version: turn + 1,
            discussion: makeDiscussion({ turn_count: turn, version: turn + 1 })
          })
        })
      ],
      `v2.cursor.${2 + turn * 2}`,
      2 + turn * 2
    )
  }
}

describe('discussions in the local chat store', () => {
  it.each([
    ['the other owner', BEN],
    ['the owner who opened it', AVA]
  ])('counts and previews only the card for %s, however many turns arrive', (_who, viewer) => {
    const store = openDiscussion(viewer)
    const before = store.getConversationView(CONV_ID)
    expect(before?.unreadCount).toBe(1)
    expect(before?.lastMessage?.body).toBe('Split the launch budget')

    postTurns(store, 6)

    const after = store.getConversationView(CONV_ID)
    expect(after?.unreadCount).toBe(1)
    expect(after?.lastMessage?.body).toBe('Split the launch budget')
    // The turns are stored and readable; they are only left out of the main-chat counts.
    expect(store.readHistoryPage(CONV_ID)?.view.messages).toHaveLength(7)
    store.close()
  })

  it('counts and previews the reply the bot leaves in the main chat once both agree', () => {
    const store = openDiscussion(AVA)
    postTurns(store, 6)
    const { delegation_id: id, to_bot_id } = makeBotDelegation()
    store.applySyncBatch(
      [
        makeSyncEvent(20, 'message.created', {
          message: {
            ...makeServerMessage(20, BEN, 'Finance keeps 60k.'),
            kind: 'bot_reply',
            sender_kind: 'bot',
            sender_bot_id: to_bot_id,
            metadata: {
              discussion_outcome: { id, topic: 'Split the launch budget', status: 'agreed' }
            }
          },
          conversation: makeConversation({ latestSeq: 20 })
        })
      ],
      'v2.cursor.20',
      20
    )
    const view = store.getConversationView(CONV_ID)
    expect(view?.unreadCount).toBe(2)
    expect(view?.lastMessage?.body).toBe('Finance keeps 60k.')
    store.close()
  })

  it('still counts and previews an ordinary message after the turns', () => {
    const store = openDiscussion(AVA)
    postTurns(store, 2)
    store.applySyncBatch(
      [
        makeSyncEvent(9, 'message.created', {
          message: makeServerMessage(9, BEN, 'Looks good'),
          conversation: makeConversation({ latestSeq: 9 })
        })
      ],
      'v2.cursor.9',
      9
    )
    const view = store.getConversationView(CONV_ID)
    expect(view?.unreadCount).toBe(2)
    expect(view?.lastMessage?.body).toBe('Looks good')
    store.close()
  })

  it.each([
    ['nested in another key', 'person', { x: { discussion_id: 1 } }],
    ['nested, from a bot', 'bot', { x: { discussion_id: 'd1' } }],
    ['only a word in a list', 'person', { tags: ['discussion_id'] }],
    ['null', 'bot', { discussion_id: null }]
  ])('counts and previews a message whose discussion_id is %s', (_name, sender_kind, metadata) => {
    const store = openDiscussion(AVA)
    store.applySyncBatch(
      [
        makeSyncEvent(9, 'message.created', {
          message: {
            ...makeServerMessage(9, BEN, 'Do not miss this'),
            sender_kind,
            ...(sender_kind === 'bot' ? { sender_bot_id: makeBotDelegation().to_bot_id } : {}),
            metadata
          },
          conversation: makeConversation({ latestSeq: 9 })
        })
      ],
      'v2.cursor.9',
      9
    )
    const view = store.getConversationView(CONV_ID)
    expect(view?.unreadCount).toBe(2)
    expect(view?.lastMessage?.body).toBe('Do not miss this')
    store.close()
  })

  it.each([
    [
      'a turn an owner wrote after taking over',
      { discussion_id: 'd1', discussion_speaker: 'person' }
    ],
    ['a message the server keeps out of unread', { exclude_from_unread: true }]
  ])('leaves %s out of the unread count and the preview', (_name, metadata) => {
    const store = openDiscussion(AVA)
    const before = store.getConversationView(CONV_ID)
    store.applySyncBatch(
      [
        makeSyncEvent(9, 'message.created', {
          message: { ...makeServerMessage(9, BEN, 'My turn'), sender_kind: 'person', metadata },
          conversation: makeConversation({ latestSeq: 9 })
        })
      ],
      'v2.cursor.9',
      9
    )
    const view = store.getConversationView(CONV_ID)
    expect(view?.unreadCount).toBe(before?.unreadCount)
    expect(view?.lastMessage?.body).toBe(before?.lastMessage?.body)
    store.close()
  })

  it('counts a message whose stored metadata cannot be read', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'chat-discussions-'))
    tempDirs.push(dir)
    const path = chatStoreDatabasePath(dir, AVA)
    const store = await ChatStore.open(AVA, path)
    store.applySyncBatch(
      [
        makeSyncEvent(1, 'message.created', {
          message: {
            ...makeServerMessage(1, BEN, 'Hello'),
            sender_kind: 'bot',
            sender_bot_id: makeBotDelegation().to_bot_id
          },
          conversation: makeConversation({ latestSeq: 1 })
        })
      ],
      'v2.cursor.1',
      1
    )
    const db = new SyncDatabase(path)
    db.prepare("UPDATE message SET metadata_json = '{broken'").run()
    db.close()
    expect(store.getConversationView(CONV_ID)?.unreadCount).toBe(1)
    store.close()
  })

  it('follows discussion.updated in place and ignores an older snapshot', () => {
    const store = openDiscussion(BEN)
    postTurns(store, 3)
    const id = makeBotDelegation().delegation_id
    expect(store.getDelegation(id)?.discussion).toMatchObject({ phase: 'active', turnCount: 3 })

    store.upsertDelegation(makeBotDelegation({ version: 2, discussion: makeDiscussion() }))
    expect(store.getDelegation(id)?.discussion?.turnCount).toBe(3)

    // A reader without discussion support must not erase what this one knows.
    store.upsertDelegation(makeBotDelegation({ version: 9, state: 'accepted' }))
    expect(store.getDelegation(id)?.discussion?.turnCount).toBe(3)
    store.close()
  })

  it('keeps the number the service gave a delegation when an older reader sends none', () => {
    const store = openDiscussion(BEN)
    const id = makeBotDelegation().delegation_id
    expect(store.getDelegation(id)?.itemNumber).toBeUndefined()
    store.upsertDelegation(makeBotDelegation({ version: 2, item_number: 7 }))
    expect(store.getDelegation(id)?.itemNumber).toBe(7)
    store.upsertDelegation(makeBotDelegation({ version: 3 }))
    expect(store.getDelegation(id)?.itemNumber).toBe(7)
    store.close()
  })

  it('adds the newer delegation columns to a version 5 store and keeps its delegations', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'knotport-discussion-migration-'))
    tempDirs.push(dir)
    const path = chatStoreDatabasePath(dir, AVA)
    const created = await ChatStore.open(AVA, path)
    created.upsertDelegation(makeBotDelegation())
    created.close()
    const old = new SyncDatabase(path)
    old.exec('ALTER TABLE delegation DROP COLUMN discussion_json')
    old.exec('ALTER TABLE delegation DROP COLUMN item_number')
    old.pragma('user_version = 5')
    old.close()

    const store = await ChatStore.open(AVA, path)
    const id = makeBotDelegation().delegation_id
    expect(store.getDelegation(id)?.subject).toBe('Split the launch budget')
    expect(store.getDelegation(id)?.discussion).toBeUndefined()
    store.upsertDelegation(
      makeBotDelegation({ version: 2, item_number: 3, discussion: makeDiscussion() })
    )
    expect(store.getDelegation(id)?.discussion?.turnBudget).toBe(6)
    expect(store.getDelegation(id)?.itemNumber).toBe(3)
    store.close()
  })
})
