// The workers a page names that its chat started long ago, and how many of them are looked up.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { testKnotportSessionId } from '../../../shared/agent-session/identity/knotport-session-address-test-fixture'
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import type { KnotportRuntimeService } from '../knotport-runtime'
import type * as SessionSenders from '../orchestration/db/dispatch-context/session-sender-dispatches'
import { OrchestrationDb } from '../orchestration/db/orchestration-db'
import { gatewayPageCards } from './gateway-page-cards'
import { readGatewayPageWorkers } from './gateway-page-workers'
import { gatewayPresentation } from './gateway-presentation'
import {
  batch,
  beside,
  BOT,
  HOME,
  journal,
  mail,
  MAP,
  move,
  note,
  started,
  TIMES,
  worker,
  type Entry
} from './gateway-presentation.test-fixture'
import { drawnRows } from './gateway-presentation-reading.test-fixture'
import { readVisibleThread } from './gateway-visible-thread'

const calls = vi.hoisted(() => ({
  recent: vi.fn(),
  older: vi.fn(),
  named: vi.fn<typeof SessionSenders.readSessionDispatchIdsNamed>()
}))
vi.mock('../rpc/methods/orchestration/worker/session-workers-method', () => ({
  readSessionWorkers: calls.recent,
  readDispatchWorkers: calls.older
}))
vi.mock('../orchestration/db/dispatch-context/session-sender-dispatches', async (original) => {
  const senders = await original<typeof SessionSenders>()
  calls.named.mockImplementation(senders.readSessionDispatchIdsNamed)
  return { ...senders, readSessionDispatchIdsNamed: calls.named }
})

/** The most a page looks up. */
const MOST = 160
const STARTED = 180
const AT = 1_800_000_000_000
let db: OrchestrationDb
/** The chat's Dispatches, oldest first, each by an address of its own. All of them went well. */
let ids: string[]

beforeEach(() => {
  vi.clearAllMocks()
  db = new OrchestrationDb(':memory:')
  const run = db.createRun({ objective: 'o', coordinatorHandle: null, coordinatorPaneKey: null })
  ids = Array.from(
    { length: STARTED },
    (_, index) =>
      db.createDispatchContext({
        taskId: db.createTask({ runId: run.id, spec: 'Draw the map' }).id,
        assigneeHandle: `chat_${index}`,
        creator: { kind: 'terminal', handle: 'c', knotportSessionId: testKnotportSessionId(HOME) },
        maxDepth: 4
      }).id
  )
  db.db
    .prepare('UPDATE dispatch_contexts SET creator_knotport_session_id = ?, dispatched_at = ?')
    .run(HOME, '2027-01-15 07:00:00')
  calls.recent.mockResolvedValue([])
  calls.older.mockImplementation(async (_runtime, dispatchIds: string[]) =>
    dispatchIds.map((dispatchId) =>
      worker(dispatchId, {
        dispatchId,
        address: `chat_${ids.indexOf(dispatchId)}`,
        chatSessionId: null,
        state: 'completed',
        settledAt: AT
      })
    )
  )
})
afterEach(() => db.close())

type NamedBy = 'Dispatch' | 'sender'
/** One piece of mail of these workers, named by their Dispatches or by who sent it. */
function mailOf(id: string, from: number, count: number, by: NamedBy): Entry {
  const { body } = mail(id, 'Atlas', 'Reports')
  if (body.kind !== 'message' || !body.from) {
    throw new Error('Mail is a message.')
  }
  const senders = Array.from({ length: count }, (_, index) => ({
    party: {
      address: by === 'Dispatch' ? `dispatch:${ids[from + index]}` : `chat_${from + index}`,
      terminalHandle: null,
      knotportSessionId: null
    },
    name: 'Worker',
    agent: 'codex' as const
  }))
  return { id, body: { ...body, from: { ...body.from, senders } } }
}

function service(): KnotportRuntimeService {
  const runtime = { getOrchestrationDb: () => db }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the Dispatches are read from it; its workers are mocked above.
  return runtime as unknown as KnotportRuntimeService
}

async function read(items: AgentJournalRenderItem[]) {
  const { messages } = gatewayPageCards(items)
  const { unsure } = await readGatewayPageWorkers(service(), HOME, items, messages, false)
  return [...unsure]
}
const observed = (): string[] => calls.older.mock.calls.flatMap(([, dispatchIds]) => dispatchIds)
const lookups = (): number =>
  calls.named.mock.calls.reduce(
    (sum, [, , { dispatchIds, senders }]) => sum + dispatchIds.length + senders.length,
    0
  )

it.each<[NamedBy, NamedBy, NamedBy]>([
  ['Dispatch', 'Dispatch', 'Dispatch'],
  ['sender', 'sender', 'sender'],
  ['Dispatch', 'sender', 'Dispatch'],
  ['sender', 'Dispatch', 'sender']
])('looks up no more than its limit, however they are named: %s, %s, %s', async (...by) => {
  const page = journal(
    1,
    beside(
      mailOf('oldest', 0, 60, by[0]),
      mailOf('middle', 60, 60, by[1]),
      mailOf('newest', 120, 60, by[2])
    )
  )
  // The newest rows first; one that names a worker nobody looked up isn't known to tell of no failure.
  expect(await read(page)).toEqual(['oldest'])
  expect(lookups()).toBe(MOST)
  expect(observed()).toHaveLength(MOST)
  expect(new Set(observed()).size).toBe(MOST)
  expect(observed()).toContain(ids.at(-1))
})

it.each<NamedBy>(['Dispatch', 'sender'])(
  'is unsure of mail when the worker that was found by its %s has no record',
  async (by) => {
    const page = journal(1, beside(mailOf('m0', 0, 1, by), mailOf('m1', 1, 1, by)))
    expect(await read(page)).toEqual([])
    calls.older.mockResolvedValue([])
    expect(await read(page)).toEqual(['m0', 'm1'])
  }
)

it.each([
  ['is not found', 'dispatch_gone'],
  ['is found but has no record', null]
])(
  'does not take mail of a Dispatch that %s for that of another its chat ran',
  async (_what, gone) => {
    const [first, second] = ids
    const dispatchId = gone ?? second!
    const session = testKnotportSessionId('session_Atlas')
    const went = (id: string) =>
      worker('Atlas', { dispatchId: id, state: 'completed', settledAt: AT, summary: 'Piers drawn' })
    calls.recent.mockResolvedValue([went(first!)])
    calls.older.mockResolvedValue([])
    const start = started('start', 'Atlas', 'Draw the map')
    const both = batch('both', 'Two reports', 'Atlas', 'Atlas')
    if (start.body.kind !== 'agent-start' || both.body.kind !== 'message' || !both.body.from) {
      throw new Error('A start is one, and mail is a message.')
    }
    const [atlas] = both.body.from.senders
    // The other one as a host sends it that doesn't say what it is to the chat.
    const party = {
      address: `dispatch:${dispatchId}`,
      terminalHandle: null,
      knotportSessionId: session
    }
    const senders = [atlas!, { name: 'Birch', agent: 'codex' as const, party }]
    const items = journal(
      1,
      beside(
        { ...start, body: { ...start.body, dispatchId: first! } },
        note('link', [{ ...MAP, status: 'working', event: 'linked', refs: [`dispatch:${first}`] }]),
        { ...both, body: { ...both.body, from: { ...both.body.from, senders } } },
        note('times', [move(TIMES, 'working')])
      )
    )
    const cards = gatewayPageCards(items)
    const present = async () => {
      const { rows } = gatewayPresentation({
        items,
        cards,
        visible: readVisibleThread(items, undefined, { botId: BOT, inherited: new Set() }),
        asks: new Map(),
        silentTurns: new Set(),
        ...(await readGatewayPageWorkers(service(), HOME, items, cards.messages, false))
      })!
      return { drawn: drawnRows({ rows }), row: rows.find(({ id }) => id === 'both') }
    }
    const { drawn, row } = await present()
    expect(calls.named.mock.lastCall![2].dispatchIds).toEqual([dispatchId])
    expect(observed()).toEqual(gone ? [] : [dispatchId])
    expect(drawn).toEqual([{ row: 'start' }, { row: 'both' }, { row: 'times:item-times' }])
    expect(row).toMatchObject({ type: 'row', inline: { updates: [{ id: 'both' }] } })
    expect(JSON.stringify(row)).not.toMatch(/outcome|workerSummary|Piers drawn|item-map|itemUID/)
    // With its own record it is one more that went well.
    calls.recent.mockResolvedValue([went(first!), went(dispatchId)])
    expect((await present()).drawn).toEqual([{ fold: ['start', 'both', 'times:item-times'] }])
  }
)

it('counts one named again, and those it knows already, once or not at all', async () => {
  const known = ids.slice(0, 20)
  calls.recent.mockResolvedValue(
    known.map((dispatchId, index) =>
      worker(dispatchId, { dispatchId, address: `chat_${index}`, chatSessionId: null })
    )
  )
  const page = journal(
    1,
    beside(
      mailOf('known', 0, 20, 'Dispatch'),
      mailOf('all', 20, MOST, 'Dispatch'),
      mailOf('again', 20, MOST, 'Dispatch')
    )
  )
  expect(await read(page)).toEqual([])
  expect(lookups()).toBe(MOST)
  expect(observed()).toHaveLength(MOST)
})

it('counts the workers whose starts it holds', async () => {
  const [first] = ids
  const start = started('start', 'Atlas', 'Draw the map')
  if (start.body.kind !== 'agent-start') {
    throw new Error('A start is one.')
  }
  const page = journal(
    1,
    beside(
      { ...start, body: { ...start.body, dispatchId: first! } },
      mailOf('mail', 1, MOST, 'Dispatch')
    )
  )
  expect(await read(page)).toEqual(['start'])
  expect(observed()).toHaveLength(MOST)
  expect(observed()).not.toContain(first)
})
