import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import SyncDatabase from '../../sqlite/sync-database'
import { BotItemsStore } from '../bot-items-store'

const directories: string[] = []
afterEach(() =>
  directories.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true }))
)

const KEY = { delegationId: 'd1', botId: 'bot_self' }

function openStore() {
  const dir = mkdtempSync(join(tmpdir(), 'discussion-ledger-'))
  directories.push(dir)
  const path = join(dir, 'bot-items.sqlite')
  return { path, store: BotItemsStore.open(path) }
}

it('keeps each bot’s record of each discussion, in order, and drops it with the bot', () => {
  const { store } = openStore()
  expect(store.discussionLedger(KEY)).toEqual([])
  store.discussionLedgerAdd(KEY, { kind: 'consent', brief: 'Private' })
  store.discussionLedgerAdd(KEY, { kind: 'owner_answer', turnIndex: 1, question: 'q', answer: 'a' })
  store.discussionLedgerAdd({ ...KEY, delegationId: 'd2' }, { kind: 'consent' })
  store.discussionLedgerAdd({ ...KEY, botId: 'bot_other' }, { kind: 'consent' })
  expect(store.discussionLedger(KEY)).toEqual([
    { kind: 'consent', brief: 'Private' },
    { kind: 'owner_answer', turnIndex: 1, question: 'q', answer: 'a' }
  ])
  store.deleteBot(KEY.botId)
  expect(store.discussionLedger(KEY)).toEqual([])
  expect(store.discussionLedger({ ...KEY, botId: 'bot_other' })).toHaveLength(1)
})

it('refuses to read past a record it cannot understand', () => {
  const { path, store } = openStore()
  store.discussionLedgerAdd(KEY, { kind: 'consent' })
  const db = new SyncDatabase(path)
  db.prepare("UPDATE discussion_ledger SET data = '{}'").run()
  db.close()
  expect(() => store.discussionLedger(KEY)).toThrow()
})
