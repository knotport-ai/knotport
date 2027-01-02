// A turn is read by its own keys: what lies between it and what opened it costs nothing, and no read
// costs more than the limit. `work` counts every row that reaches our code; the plans tell that SQLite
// goes through no others to find them.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import Database from '../../sqlite/sync-database'
import { codexProviderHandle } from '../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle-encoding'
import {
  agentJournalItemKey,
  agentJournalSubmissionKey
} from '../../../shared/agent-session/journal/agent-session-journal-item-key'
import type {
  AgentJournalItemBody,
  AgentJournalMessageItem
} from '../../../shared/agent-session/journal/agent-session-journal-types'
import { agentSessionSendBodyFingerprint } from '../../../shared/agent-session/requests/structured-agent-session-send-mutation'
import { ensureAgentSessionAttachmentClaimTables } from '../agent-session-attachments/agent-session-attachment-claims'
import { applyJournalDomainDispatch } from './journal-domain-dispatch'
import { applyJournalDomainItem } from './journal-domain-item'
import { migrateJournalDomainSchema } from './journal-domain-schema'
import { applyJournalDomainSubmission } from './journal-domain-submission-admission'
import {
  JOURNAL_TURN_ENTRIES_LIMIT as LIMIT,
  readJournalDomainTurnEntries
} from './journal-domain-turn-entries'
import { JournalSqlScope } from './journal-sql-scope'
import type { ResolveDispatchInput } from './journal-store-contracts'

const target = { sessionId: 'chat', epoch: 'epoch' }
const identity = {
  sessionId: 'chat',
  workspaceId: 'workspace',
  hostId: 'host',
  agent: 'codex' as const,
  providerHandle: codexProviderHandle('thread')
}

let directory: string
let db: Database
let now: number
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'knotport-turn-entries-'))
  db = new Database(join(directory, 'journal.sqlite'))
  migrateJournalDomainSchema(db)
  ensureAgentSessionAttachmentClaimTables(db)
  db.prepare(`INSERT INTO journal_chat_state(session_id,workspace_id,epoch,last_sequence,highest_fence)
    VALUES('chat','workspace','epoch',0,1)`).run()
  now = 1_800_000_000_000
  db.exec('BEGIN IMMEDIATE')
})
afterEach(() => {
  db.close()
  rmSync(directory, { recursive: true, force: true })
})

const named = (id: string) => ({ provider: 'knotport', clientMessageId: id }) as const
const keyOf = (id: string): string => agentJournalItemKey(named(id))
/** How the agent names what it took up. */
const echoOf = (turnId: string) =>
  ({ provider: 'codex', threadId: 'thread', turnId, ordinal: 1 }) as const

function write(id: string, body: AgentJournalItemBody, turn?: string): void {
  const turnScope = turn
    ? { kind: 'turn' as const, turnItemId: keyOf(turn) }
    : { kind: 'thread' as const }
  const options = { turnScope, fence: 1 }
  applyJournalDomainItem(db, target, { kind: 'item', identity: named(id), body, options }, now++)
}

const says = (text: string, role: 'user' | 'assistant' = 'user'): AgentJournalMessageItem => ({
  kind: 'message',
  role,
  blocks: [{ type: 'text', text }]
})
const ran = (head = ''): AgentJournalItemBody => ({
  kind: 'tool-call',
  name: 'shell',
  callId: 'call',
  input: {},
  state: 'completed',
  output: { head, byteLength: head.length, digest: 'd', truncated: false }
})

/** A finished turn with these steps, opened by the entry of that key. */
function turn(id: string, steps: readonly AgentJournalItemBody[], opener = keyOf(id)): void {
  const end = { state: 'completed', outcome: 'success', userItemId: opener } as const
  write(id, { kind: 'turn', turnId: id, ...end })
  steps.forEach((body, n) => write(`${id}-${n}`, body, id))
}
const steps = (count: number, head?: string) => Array.from({ length: count }, () => ran(head))

/** Sends it, into a turn that runs if it is `into` one, and has the agent take it up as `echo`. */
function send(
  id: string,
  { echo = id, into, answered }: { echo?: string; into?: string; answered?: string } = {}
): void {
  const body = says(id)
  const sent = {
    clientMessageId: id,
    body,
    payloadFingerprint: agentSessionSendBodyFingerprint('chat', body),
    fence: 1,
    origin: 'client' as const,
    source: { kind: 'user' as const },
    handoverRecorded: true as const
  }
  const submission = { kind: 'submission' as const, input: sent }
  applyJournalDomainSubmission(db, directory, target, submission, { identity }, now++)
  const settle = (input: ResolveDispatchInput) =>
    applyJournalDomainDispatch(db, target, { kind: 'dispatch', input }, now++)
  const of = { clientMessageId: id, fence: 1 }
  if (into) {
    settle({ ...of, state: 'pending', turnScope: { kind: 'turn', turnItemId: keyOf(into) } })
  }
  const answeredInTurn = answered && { turn: named(answered), via: 'start' as const }
  settle({
    ...of,
    state: 'accepted',
    providerIdentity: echoOf(echo),
    ...(answeredInTurn ? { answeredInTurn } : {})
  })
}

function read(...turns: string[]) {
  const scope = new JournalSqlScope(db, 'chat', 'epoch')
  const { items, submissions, unread } = readJournalDomainTurnEntries(scope, turns.map(keyOf))
  return {
    items: items.map(({ itemId }) => itemId),
    sends: submissions.map(({ clientMessageId }) => clientMessageId),
    unread,
    ...scope.work
  }
}

describe('the entries of a turn', () => {
  it('cost the same however long ago it was asked for, and whatever the chat did since', () => {
    const late = ['mail', 'late', 'late-0', 'late-1', 'late-2'].map(keyOf)
    const costs = [2, 400].map((between) => {
      db.exec('SAVEPOINT chat')
      write('mail', says('The pier is drawn.'))
      for (let n = 0; n < between; n += 1) {
        write(`ask-${n}`, says('Go on.'))
        turn(`t${n}`, steps(2), keyOf(`ask-${n}`))
      }
      turn('late', steps(3), keyOf('mail'))
      for (let n = 0; n < between; n += 1) {
        write(`card-${n}`, says('Noted.', 'assistant'))
      }
      const { items, rows } = read('late')
      db.exec('ROLLBACK TO chat')
      expect(items).toEqual(late)
      return rows
    })
    expect(costs[1]).toEqual(costs[0])
  })

  it('are found by their keys, without going through a stretch of the chat', () => {
    send('mail')
    turn('late', [...steps(2), says('And the quay.')], agentJournalSubmissionKey('mail'))
    const prepare = db.prepare.bind(db)
    const statements = new Set<string>()
    db.prepare = (sql: string) => (statements.add(sql), prepare(sql))
    read('late')
    const visits = [...statements].flatMap((sql) =>
      prepare(`EXPLAIN QUERY PLAN ${sql}`)
        .all()
        .map(({ detail }) => String(detail))
        .filter((detail) => /^(?:SCAN|SEARCH) journal_/.test(detail))
    )
    const byKey =
      /^SEARCH journal_\w+ USING (?:INTEGER PRIMARY KEY \(rowid=\?\)|(?:PRIMARY KEY|INDEX \w+) \(session_id=\? AND epoch=\? AND (?:\w+|<expr>)=\?\))$/
    expect(visits.length).toBeGreaterThan(5)
    expect(visits.filter((detail) => !byKey.test(detail))).toEqual([])
  })

  const sentAs = agentJournalSubmissionKey
  it.each<[string, string[], () => void]>([
    [
      'opened it',
      ['mail'],
      () => {
        send('mail')
        turn('late', steps(1), sentAs('mail'))
      }
    ],
    [
      'opened it by the name the agent gave that, with any other of that name',
      ['mail', 'more'],
      () => {
        send('mail', { echo: 'both' })
        send('more', { echo: 'both' })
        turn('late', steps(1), agentJournalItemKey(echoOf('both')))
      }
    ],
    [
      'was answered in it',
      ['mail'],
      () => {
        send('mail', { answered: 'late' })
        turn('late', steps(1), keyOf('unheard'))
      }
    ],
    [
      'was said in it',
      ['mail'],
      () => {
        turn('late', steps(1))
        send('mail', { into: 'late' })
      }
    ]
  ])('come with the send that %s', (_what, sends, sent) => {
    send('before')
    sent()
    send('after')
    write('beside', says('Noted.', 'assistant'))
    const told = read('late')
    expect(told.sends).toEqual(sends)
    const own = [...sends.map(sentAs), keyOf('late'), keyOf('late-0')]
    expect(told.items.toSorted()).toEqual(own.toSorted())
  })

  it('are not there for a turn that is gone', () => {
    turn('kept', steps(1))
    expect(read('gone', 'kept')).toMatchObject({
      items: [keyOf('kept'), keyOf('kept-0')],
      unread: [keyOf('gone')]
    })
  })
})

describe('a read of turns', () => {
  const NOTHING = { items: [], sends: [] }

  it('looks up no more entries than the limit, and leaves out a turn that has more', () => {
    turn('long', steps(LIMIT.rows + 400))
    turn('short', steps(1))
    const told = read('long', 'short')
    // Nothing is looked up after the limit, so the turn that would fit is left too.
    expect(told).toMatchObject({ ...NOTHING, unread: [keyOf('long'), keyOf('short')] })
    expect(told.rows).toBe(LIMIT.rows + 1)
    expect(told.decodedBytes).toBe(0)
  })

  it('gives a turn that just fits', () => {
    // Its record is found by its id, and again as what opened it.
    turn('fits', steps(LIMIT.rows - 2))
    expect(read('fits')).toMatchObject({ unread: [], rows: LIMIT.rows + LIMIT.rows - 1 })
    write('more', ran(), 'fits')
    expect(read('fits')).toMatchObject({ ...NOTHING, unread: [keyOf('fits')] })
  })

  it.each<[string, number, AgentJournalItemBody]>([
    ['in its words', 300, says('x'.repeat(15_000), 'assistant')],
    // Such an output is packed beside its entry, where it takes next to nothing.
    ['in outputs saved beside its entries', 80, ran('x'.repeat(60_000))]
  ])('reads no more bytes than the limit, %s, and still gives a turn that fits', (_w, n, body) => {
    expect(n * JSON.stringify(body).length).toBeGreaterThan(LIMIT.bytes)
    turn('big', Array<AgentJournalItemBody>(n).fill(body))
    turn('small', steps(1))
    const told = read('big', 'small')
    expect(told.unread).toEqual([keyOf('big')])
    expect(told.items).toEqual([keyOf('small'), keyOf('small-0')])
    expect(told.decodedBytes).toBeLessThan(2_000)
    // A little less of it can be read.
    turn('less', Array<AgentJournalItemBody>(Math.floor(n * 0.8)).fill(body))
    expect(read('less').unread).toEqual([])
  })

  it('has one limit for all of its turns', () => {
    const size = Math.ceil(LIMIT.bytes / 300)
    for (const id of ['one', 'two', 'three']) {
      turn(id, steps(120, 'x'.repeat(size)))
    }
    expect(read('one', 'two', 'three').unread).toEqual([keyOf('three')])
  })
})
