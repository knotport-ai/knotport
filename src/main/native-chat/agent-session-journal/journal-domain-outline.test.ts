import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  AgentJournalMessageItem,
  AgentJournalRenderItem
} from '../../../shared/agent-session/journal/agent-session-journal-types'
import type { SqliteStatement } from '../../sqlite/sqlite-statement'
import Database from '../../sqlite/sync-database'
import { runJournalTransaction } from './database/journal-database'
import { migrateJournalDomainSchema } from './database/journal-domain-migrations'
import { writeJournalDomainCurrentItem } from './journal-domain-current-item'
import { readJournalDomainOutline, saveJournalDomainOutlineCache } from './journal-domain-outline'
import {
  OUTLINE_LOOKUP_MAX_BYTES,
  OUTLINE_LOOKUP_MAX_ROWS,
  withVerifiedHumanRequests
} from './journal-outline-human-requests'
import { JournalSqlScope } from './journal-sql-scope'

const TARGET = { sessionId: 'chat-1', epoch: 'epoch-1' }
const BUDGET_BYTES = 64 * 1024

const closers: (() => void)[] = []
afterEach(() => {
  vi.restoreAllMocks()
  for (const close of closers.splice(0)) {
    close()
  }
})

function chatWithPrompts(
  prompts: Readonly<Record<string, Partial<AgentJournalMessageItem>>>
): Database.Database {
  const db = new Database(':memory:')
  closers.push(() => db.close())
  migrateJournalDomainSchema(db)
  db.prepare(
    `INSERT INTO journal_chat_state(session_id,workspace_id,epoch,last_sequence,highest_fence)
    VALUES(?,?,?,?,1)`
  ).run(TARGET.sessionId, 'workspace-1', TARGET.epoch, Object.keys(prompts).length)
  runJournalTransaction(db, () => {
    for (const [index, [itemId, marks]] of Object.entries(prompts).entries()) {
      const place = index + 1
      const item: AgentJournalRenderItem = {
        itemId,
        revision: 1,
        sequence: place,
        observedAt: place,
        turnScope: { kind: 'thread' },
        body: {
          kind: 'message',
          role: 'user',
          blocks: [{ type: 'text', text: 'Check the build' }],
          ...marks
        }
      }
      writeJournalDomainCurrentItem(db, TARGET, {
        item,
        ordinal: place,
        hidden: false,
        ownerFence: 1
      })
    }
  })
  return db
}

const scopeOf = (db: Database.Database) => new JournalSqlScope(db, TARGET.sessionId, TARGET.epoch)

const read = (db: Database.Database, budgetBytes = BUDGET_BYTES) =>
  readJournalDomainOutline(scopeOf(db), budgetBytes)

it('serves a saved outline, but builds one again that an older build saved without its writers', () => {
  const db = chatWithPrompts({ prompt: {} })
  const built = read(db)
  expect(built.outline.entries).toEqual([
    expect.objectContaining({ itemId: 'prompt', humanRequest: true })
  ])
  expect(saveJournalDomainOutlineCache(db, built.cache!)).toBe(true)
  expect(read(db)).toEqual({ outline: built.outline })

  const { humanRequestsMarked: _marked, entries, ...older } = built.outline
  const saved = {
    ...older,
    entries: entries.map(({ humanRequest: _humanRequest, ...entry }) => entry)
  }
  expect(saveJournalDomainOutlineCache(db, { ...built.cache!, json: JSON.stringify(saved) })).toBe(
    true
  )
  const again = read(db)
  expect(again.outline).toEqual(built.outline)
  // It comes back with what replaces the older one.
  expect(again.cache).toEqual(built.cache)
})

const requests = (db: Database.Database, budgetBytes?: number) =>
  read(db, budgetBytes).outline.entries.map(({ itemId, humanRequest }) => [itemId, humanRequest])

/** Leaves the rows as an older build saved them: without who sent each, and without saying so. */
function asOlderBuildSaved(db: Database.Database): void {
  db.exec(`UPDATE journal_items SET outline_source_json=
    json_remove(outline_source_json,'$.originRead','$.message.nonPersonOrigin')`)
}

const setColumn = (
  db: Database.Database,
  column: 'payload_json' | 'outline_source_json',
  itemId: string,
  json: string
) => db.prepare(`UPDATE journal_items SET ${column}=? WHERE item_id=?`).run(json, itemId)

describe('rows an older build saved', () => {
  it('know what no person wrote, as rows this build saves do', () => {
    const db = chatWithPrompts({
      typed: { typedBy: { by: 'host' } },
      run: { origin: 'automation-run' },
      'run without its origin': { automationRun: JSON.parse('{"runId":"run-1"}') },
      source: { memorySource: 'Deploys' },
      agent: { typedBy: { by: 'agent' } },
      'unreadable sender': { from: JSON.parse('{"kind":"agent"}') },
      unmarked: {}
    })
    const expected = [
      ['typed', true],
      ['run', undefined],
      ['run without its origin', undefined],
      ['source', undefined],
      ['agent', undefined],
      ['unreadable sender', undefined],
      ['unmarked', true]
    ]
    expect(requests(db)).toEqual(expected)

    asOlderBuildSaved(db)
    expect(
      db
        .prepare(`SELECT 1 FROM journal_items
          WHERE outline_source_json LIKE '%nonPerson%' OR outline_source_json LIKE '%originRead%'`)
        .get()
    ).toBeUndefined()
    expect(requests(db)).toEqual(expected)
  })

  it.each([
    ['cut short', '{"itemId":"damaged","body":{"kind":"message"'],
    ['not an item', 'null'],
    ['without a body', '{"itemId":"damaged"}'],
    ['without its id', '{"body":{"kind":"message","role":"user","blocks":[]}}'],
    [
      'of another message',
      '{"itemId":"before","body":{"kind":"message","role":"user","blocks":[]}}'
    ],
    ['of another kind', '{"itemId":"damaged","body":{"kind":"status","text":"Ready"}}'],
    [
      'not a prompt',
      '{"itemId":"damaged","body":{"kind":"message","role":"assistant","blocks":[]}}'
    ]
  ])('list a message whose stored form is %s, but not as a request', (_name, payload) => {
    const db = chatWithPrompts({ before: {}, damaged: {}, after: {} })
    asOlderBuildSaved(db)
    setColumn(db, 'payload_json', 'damaged', payload)
    expect(requests(db)).toEqual([
      ['before', true],
      ['damaged', undefined],
      ['after', true]
    ])
  })

  it('list a message that is gone, but not as a request', () => {
    const db = chatWithPrompts({ kept: {} })
    const { outline } = read(db)
    const [kept] = outline.entries
    const gone = { ...kept, itemId: 'gone' }
    const { humanRequest: _humanRequest, ...unknown } = gone
    expect(
      withVerifiedHumanRequests(scopeOf(db), { ...outline, entries: [gone, kept] }, () => false)
        .entries
    ).toEqual([unknown, kept])
  })
})

it.each([
  ['cut short', '{"item":{"itemId":"damaged"'],
  ['empty', 'null'],
  ['without its item', '{"message":null,"preview":null,"reply":null}'],
  [
    'without its preview',
    `{"item":{"itemId":"damaged","sequence":2,"body":{"kind":"message","role":"user"}},
      "message":{"id":"damaged","role":"user","blocks":[{"type":"text","text":"Check"}]},
      "preview":null,"reply":null}`
  ]
])('leaves out only the row whose outline source is %s', (_name, source) => {
  const db = chatWithPrompts({ before: {}, damaged: {}, after: { typedBy: { by: 'agent' } } })
  setColumn(db, 'outline_source_json', 'damaged', source)
  expect(requests(db)).toEqual([
    ['before', true],
    ['after', undefined]
  ])
})

it.each([
  ['blocks', '[null]'],
  ['blocks', '[{"type":"text"}]'],
  // Damage only the projection meets, once it reads the row beside the others.
  ['blocks', '[{"type":"text","text":"Check","providerFrame":{}}]'],
  ['automationRun', '{}'],
  ['automationRun', '{"runId":"run-1","automation":{}}']
])('leaves out only the row whose saved %s hold %s', (field, value) => {
  const db = chatWithPrompts({ before: {}, damaged: {}, after: { typedBy: { by: 'agent' } } })
  db.prepare(`UPDATE journal_items
    SET outline_source_json=json_set(outline_source_json,?,json(?)) WHERE item_id='damaged'`).run(
    `$.message.${field}`,
    value
  )
  expect(requests(db)).toEqual([
    ['before', true],
    ['after', undefined]
  ])
})

it('still reads a source saved without a field for its reply', () => {
  const db = chatWithPrompts({ prompt: {} })
  db.exec(`UPDATE journal_items SET outline_source_json=json_remove(outline_source_json,'$.reply')`)
  expect(requests(db)).toEqual([['prompt', true]])
})

type ReadWork = { lookups: number; lookupBytes: number; others: number }

/** Counts what each read runs from here on: lookups in stored messages, and every other statement. */
function watchReads(db: Database.Database): { take: () => ReadWork } {
  let work: ReadWork = { lookups: 0, lookupBytes: 0, others: 0 }
  const prepare = db.prepare.bind(db)
  vi.spyOn(db, 'prepare').mockImplementation((sql) => {
    const statement = prepare(sql)
    const ran = <T>(result: T): T => {
      if (!sql.includes('payload_json')) {
        work.others += 1
        return result
      }
      work.lookups += 1
      for (const value of Object.values(result ?? {})) {
        work.lookupBytes += typeof value === 'string' ? Buffer.byteLength(value) : 0
      }
      return result
    }
    return {
      get: (...values) => ran(statement.get(...values)),
      all: (...values) => ran(statement.all(...values)),
      run: (...values) => statement.run(...values),
      iterate: (...values) => statement.iterate(...values),
      setReadBigInts: (enabled) => statement.setReadBigInts(enabled)
    } satisfies SqliteStatement
  })
  return {
    take: () => {
      const taken = work
      work = { lookups: 0, lookupBytes: 0, others: 0 }
      return taken
    }
  }
}

const prompts = (count: number, marks: Partial<AgentJournalMessageItem> = {}) =>
  Object.fromEntries(Array.from({ length: count }, (_, index) => [`ask-${index}`, marks]))

/** Past anything a read runs once: state, cache, sources, sends and the head. */
const FIXED_STATEMENTS = 12

describe('what one outline looks up in stored messages', () => {
  it('stops at its row limit in a long chat, on every read, and keeps the newest requests', () => {
    const count = OUTLINE_LOOKUP_MAX_ROWS + 300
    const db = chatWithPrompts(prompts(count))
    asOlderBuildSaved(db)
    const reads = watchReads(db)
    const budget = 1024 * 1024
    for (let round = 0; round < 3; round += 1) {
      const { outline, cache } = read(db, budget)
      const work = reads.take()
      expect(work.lookups).toBe(OUTLINE_LOOKUP_MAX_ROWS)
      expect(work.others).toBeLessThanOrEqual(FIXED_STATEMENTS)
      // Every message stays listed; one that was not looked up is not called a person's.
      expect(outline.entries.map(({ humanRequest }) => humanRequest === true)).toEqual(
        Array.from({ length: count }, (_, index) => index >= count - OUTLINE_LOOKUP_MAX_ROWS)
      )

      expect(saveJournalDomainOutlineCache(db, cache!)).toBe(true)
      reads.take()
      expect(read(db, budget)).toEqual({ outline })
      expect(reads.take().lookups).toBe(0)
      // The chat changes, which outdates the saved outline.
      db.exec('UPDATE journal_chat_state SET last_sequence=last_sequence+1')
    }
  })

  it('looks up only the messages its reply has room for', () => {
    const db = chatWithPrompts(prompts(200))
    asOlderBuildSaved(db)
    const reads = watchReads(db)
    const { outline } = read(db, 1024)
    expect(outline.omittedEntries).toBeGreaterThan(150)
    expect(outline.entries.every(({ humanRequest }) => humanRequest)).toBe(true)
    expect(reads.take().lookups).toBe(outline.entries.length)
  })

  it('stops at its byte limit, and passes over a message too long for what is left', () => {
    const long = (share: number): Partial<AgentJournalMessageItem> => ({
      blocks: [{ type: 'text', text: 'x'.repeat(Math.floor(OUTLINE_LOOKUP_MAX_BYTES * share)) }]
    })
    const db = chatWithPrompts({
      short: {},
      'too long for the rest': long(0.5),
      half: long(0.45),
      'too long for any': long(1.1),
      newest: long(0.4)
    })
    asOlderBuildSaved(db)
    const reads = watchReads(db)
    expect(requests(db)).toEqual([
      ['short', true],
      ['too long for the rest', undefined],
      ['half', true],
      ['too long for any', undefined],
      ['newest', true]
    ])
    const { lookupBytes } = reads.take()
    expect(lookupBytes).toBeGreaterThan(OUTLINE_LOOKUP_MAX_BYTES * 0.85)
    expect(lookupBytes).toBeLessThanOrEqual(OUTLINE_LOOKUP_MAX_BYTES)
  })

  it('looks up nothing for rows this build saved', () => {
    const db = chatWithPrompts(prompts(20))
    const reads = watchReads(db)
    expect(requests(db).every(([, human]) => human)).toBe(true)
    expect(reads.take().lookups).toBe(0)
  })
})
