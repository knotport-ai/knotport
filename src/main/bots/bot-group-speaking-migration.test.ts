import { describe, expect, it } from 'vitest'
import SyncDatabase from '../sqlite/sync-database'
import { BotGroupStore } from './bot-group-store'

// Groups saved before speaking modes held a `replyMode`; opening the store rewrites each once.

const MEMBERS = [
  { botId: 'bot-ada', sessionId: 'session-ada' },
  { botId: 'bot-bo', sessionId: 'session-bo' }
]

function saved(id: string, fields: Record<string, unknown>) {
  return {
    id,
    name: `Group ${id}`,
    hostId: 'local',
    revision: 3,
    folder: `group-${id}`,
    folderWorkspaceId: `folder-${id}`,
    createdAt: 1,
    members: MEMBERS,
    ...fields
  }
}

const MIGRATED = saved('migrated', {
  speaking: 'muted',
  memberSpeaking: { 'bot-ada': 'join_in' }
})

function openWith(records: readonly ReturnType<typeof saved>[]) {
  const db = new SyncDatabase(':memory:')
  new BotGroupStore(db)
  const insert = db.prepare('INSERT INTO bot_groups(id, record) VALUES (?, ?)')
  for (const record of records) {
    insert.run(record.id, JSON.stringify(record))
  }
  return { db, store: new BotGroupStore(db) }
}

function storedRecord(db: SyncDatabase, id: string): string {
  return String(db.prepare('SELECT record FROM bot_groups WHERE id = ?').get(id)?.record)
}

describe('opening the group store', () => {
  it('rewrites each saved reply mode as speaking and leaves a migrated group as it was', () => {
    const { db, store } = openWith([
      saved('mentions', { replyMode: { kind: 'mentions' } }),
      saved('all', { replyMode: { kind: 'all' } }),
      saved('bot', { replyMode: { kind: 'bot', botId: 'bot-bo' } }),
      saved('departed', { replyMode: { kind: 'bot', botId: 'bot-gone' } }),
      saved('none', {}),
      MIGRATED
    ])

    expect(
      Object.fromEntries(
        ['mentions', 'all', 'bot', 'departed', 'none'].map((id) => [
          id,
          JSON.parse(storedRecord(db, id))
        ])
      )
    ).toEqual({
      mentions: saved('mentions', { speaking: 'when_mentioned' }),
      all: saved('all', { speaking: 'join_in' }),
      bot: saved('bot', { speaking: 'when_mentioned', memberSpeaking: { 'bot-bo': 'join_in' } }),
      departed: saved('departed', { speaking: 'when_mentioned' }),
      none: saved('none', { speaking: 'when_mentioned' })
    })
    expect(storedRecord(db, 'migrated')).toBe(JSON.stringify(MIGRATED))
    expect(store.list().map((group) => group.id)).toEqual([
      'mentions',
      'all',
      'bot',
      'departed',
      'none',
      'migrated'
    ])
  })

  it('changes nothing when opened again', () => {
    const { db } = openWith([saved('bot', { replyMode: { kind: 'bot', botId: 'bot-ada' } })])
    const once = storedRecord(db, 'bot')

    new BotGroupStore(db)

    expect(storedRecord(db, 'bot')).toBe(once)
  })
})
