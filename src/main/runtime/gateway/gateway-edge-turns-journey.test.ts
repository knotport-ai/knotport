// A bot's checks that leave nothing to see, in a chat longer than the page a phone reads: written by the
// real host one entry at a time, and read again after each through the real gateway.

// First: it stands in for the host's edges before anything here loads them.
import { HOME, openPhoneJourney, type PhoneJourney } from './gateway-goal-journey.test-fixture'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  AGENT_JOURNAL_THREAD_SCOPE,
  type AgentJournalItemBody
} from '../../../shared/agent-session/journal/agent-session-journal-types'
import { agentJournalItemKey } from '../../../shared/agent-session/journal/agent-session-journal-item-key'
import { activeProviderContext } from '../../../shared/agent-session/conversation-context/agent-session-provider-context'
import { SUPERAGENT, superagent } from '../../bots/goals/goal-rollup-journey.test-fixture'
import {
  onScreen,
  refreshed,
  withOlder,
  type PhoneChat,
  type PhoneRow
} from './gateway-phone-chat.test-fixture'
import {
  rewindRigChat,
  writeRigTurn
} from '../../native-chat/agent-session-wire/host/testing/structured-agent-session-rewind-rig.test-fixture'
import {
  answers,
  asks as asksOwner,
  asksInStore,
  edits,
  FARES,
  mail,
  MAP,
  move,
  note,
  runs,
  says,
  step,
  TIMES,
  type Entry
} from './gateway-presentation.test-fixture'
import { presentationFaults } from './gateway-presentation-reading.test-fixture'
import { JournalSqlReaderPool } from '../../native-chat/agent-session-journal/journal-sql-reader-pool'
import type { GatewayThread } from './gateway-thread-reader'

let phone: PhoneJourney
let names: Map<string, string>
beforeEach(async () => {
  names = new Map()
  phone = await openPhoneJourney([superagent()])
})
afterEach(async () => {
  vi.restoreAllMocks()
  await phone.close()
})

type Write = () => Promise<unknown>
type TurnEnd = Partial<Extract<AgentJournalItemBody, { kind: 'turn' }>>

const write = async (
  identity: Parameters<ReturnType<PhoneJourney['journal']>['appendItem']>[0],
  { id, body, agentId }: Entry,
  turnItemId?: string
): Promise<string> => {
  const turnScope = turnItemId
    ? ({ kind: 'turn', turnItemId } as const)
    : AGENT_JOURNAL_THREAD_SCOPE
  const by = { fence: 1, turnScope, ...(agentId ? { agentId } : {}) }
  const written = await phone.journal(HOME).appendItem(identity, body, by)
  names.set(written.itemId, id)
  return written.itemId
}

const beside = (entry: Entry): Write[] => [
  () => write({ provider: 'knotport', clientMessageId: entry.id }, entry)
]

/** A turn as it comes: what opened it, its record while it runs, what it does, and how it ended. */
function turn(
  id: string,
  opener: Entry | null,
  rest: readonly Entry[],
  end: TurnEnd = {}
): Write[] {
  const at = (ordinal: number) =>
    ({ provider: 'codex', threadId: 'thread-1', turnId: id, ordinal }) as const
  let record = ''
  let asked: string | undefined
  const body = { kind: 'turn', turnId: id, startedAt: 1_000 } as const
  return [
    ...(opener
      ? [
          async () => {
            asked = await write({ provider: 'knotport', clientMessageId: opener.id }, opener)
          }
        ]
      : []),
    async () => {
      const userItemId = asked ?? agentJournalItemKey(at(0))
      const running = { ...body, state: 'running', userItemId } as const
      record = await write(at(0), { id, body: running })
    },
    ...rest.map((entry, index) => () => write(at(index + 1), entry, record)),
    () =>
      write(at(0), {
        id,
        body: {
          ...body,
          state: 'completed',
          outcome: 'success',
          userItemId: asked ?? record,
          completedAt: 1_400,
          ...end
        }
      })
  ]
}

/** Mail of another chat's, which is no worker of this one. */
const hears = (id: string, name: string, text: string) => mail(id, name, text, { relation: 'none' })
const steps = (id: string, count: number): Entry[] =>
  Array.from({ length: count }, (_, n) => step(`${id}-s${n}`))
const TOOK_FOUR: TurnEnd = { completedAt: 5_000 }
const quiet = (id: string): Entry => says(`${id}-quiet`, 'assistant', 'NO_REPLY')
const asked = { presentationVersion: 1 } as const

/** Every way a check goes by without a word; the phone shows what woke the bot, never the work. */
const CHECKS: ((id: string) => Write[])[] = [
  (id) => turn(id, hears(`${id}-mail`, 'Atlas', `Pier ${id} is drawn`), [quiet(id)]),
  (id) =>
    turn(id, hears(`${id}-mail`, 'Birch', `Ferry ${id} is listed`), [step(`${id}-1`), quiet(id)]),
  (id) =>
    turn(id, hears(`${id}-mail`, 'Atlas', `Quay ${id} is next`), [
      step(`${id}-1`),
      step(`${id}-2`)
    ]),
  (id) =>
    turn(id, hears(`${id}-mail`, 'Birch', `Buoy ${id} is moved`), [
      step(`${id}-1`),
      note(`${id}-moved`, [move(TIMES, 'done')]),
      quiet(id)
    ]),
  (id) => turn(id, runs(`${id}-run`), [step(`${id}-1`), quiet(id)]),
  (id) => turn(id, null, [step(`${id}-1`), quiet(id)]),
  (id) => turn(id, hears(`${id}-mail`, 'Birch', `Lamp ${id} is lit`), []),
  (id) => turn(id, null, [])
]

/** So many checks, with what became of the map told after every other one. */
const checks = (count: number, from = 0): Write[] =>
  Array.from({ length: count }, (_, n) => `t${from + n}`).flatMap((id, n) => [
    ...CHECKS[n % CHECKS.length]!(id),
    ...(n % 2 === 0 ? beside(note(`${id}-note`, [move(MAP, 'done')])) : [])
  ])

const readable = (rows: readonly PhoneRow[]) => {
  const named = (id: string) => names.get(id.replace(/:item-.*$/, '')) ?? id
  return rows.map(({ work, ...row }) => {
    const shown = 'row' in row ? named(row.row) : row.fold.map(named)
    return work === undefined ? shown : { [String(shown)]: work }
  })
}

const read = async (limit: number, before?: GatewayThread['oldestHistoryCursor']) => {
  const cursor = before && 'revision' in before ? { before } : {}
  const thread = await phone.thread({ ...asked, limit, ...cursor })
  expect(presentationFaults(thread.messages, thread.presentation)).toEqual([])
  return thread
}

/** The whole chat on one page, which is how the desktop has it. */
const wholeChat = async () => {
  const thread = await read(80)
  expect(thread.hasOlderHistory).toBe(false)
  return readable(onScreen(refreshed(null, thread)))
}

/** Writes the chat one entry at a time. After each, phones with pages of every one of these sizes read
 *  it again, and each has to have these rows. */
async function growsWhileRead(
  writes: readonly Write[],
  limits: readonly number[],
  rowsAfter: (written: number) => unknown
): Promise<void> {
  const phones = new Map<number, PhoneChat>()
  for (const [index, next] of writes.entries()) {
    await next()
    const rows = await rowsAfter(index + 1)
    for (const limit of limits) {
      const chat = refreshed(phones.get(limit) ?? null, await read(limit))
      phones.set(limit, chat)
      expect([limit, index, readable(onScreen(chat))]).toEqual([limit, index, rows])
    }
  }
}

const writeAll = async (writes: readonly Write[]): Promise<void> => {
  for (const next of writes) {
    await next()
  }
}

const asks = (): Write[] =>
  turn('t-ask', says('ask', 'user', 'Keep an eye on both.'), [says('ok', 'assistant', 'I will.')])

/** Turns that left something to see or that somebody asked for, each too long to be seen whole by a
 *  phone that reads little: what keeps it is its first entry. */
const KEPT: ((id: string) => Write[])[] = [
  (id) => turn(id, says(`${id}-says`, 'user', 'Look at the tide.'), steps(id, 9), TOOK_FOUR),
  (id) =>
    turn(
      id,
      hears(`${id}-mail`, 'Atlas', 'Rename it'),
      [edits(`${id}-e`), ...steps(id, 9)],
      TOOK_FOUR
    ),
  (id) =>
    turn(
      id,
      hears(`${id}-mail`, 'Birch', 'Count them'),
      [step(`${id}-f`, { state: 'failed' }), ...steps(id, 9), quiet(id)],
      TOOK_FOUR
    ),
  (id) =>
    turn(
      id,
      hears(`${id}-mail`, 'Atlas', 'Which fares?'),
      [note(`${id}-asks`, [asksOwner(FARES, 7, 'Which fares?')]), ...steps(id, 9), quiet(id)],
      TOOK_FOUR
    )
]

describe('a chat longer than the page a phone reads', () => {
  it('leaves no work of a check behind, however often the newest page moves past it', async () => {
    const quietChecks = checks(40)
    const before = asks()
    const writes = [...before, ...quietChecks]
    await growsWhileRead(writes, [40, 50, 12], (written) => {
      const told = [...names.values()].filter((id) => /-(?:mail|run|note|moved)$/.test(id))
      const fold = told.length > 1 ? [told] : told
      return written < before.length
        ? expect.anything()
        : ['ask', { 't-ask': 'Worked for 0s' }, 'ok', ...fold]
    })
    expect(names.size).toBeGreaterThan(150)
  })

  it('keeps the work of the turns between them, as the whole chat does', async () => {
    const writes = [...asks(), ...KEPT.flatMap((kept, n) => [...kept(`k${n}`), ...checks(1, n)])]
    await growsWhileRead(writes, [40, 24], wholeChat)
    const work = (await wholeChat()).filter((row) => typeof row === 'object' && !Array.isArray(row))
    expect(work).toEqual([
      { 't-ask': 'Worked for 0s' },
      { k0: 'Worked for 4s' },
      { k1: 'Worked for 4s' },
      { k2: 'Worked for 4s' },
      { k3: 'Worked for 4s' }
    ])
  })

  it('has the same rows read up from any entry of it, a few at a time or many', async () => {
    const writes = [...asks(), ...checks(8), ...KEPT[1]!('k1'), ...checks(8, 8)]
    await writeAll(writes)
    const whole = await wholeChat()
    for (let limit = 1; limit <= 30; limit += 1) {
      const newest = await read(limit)
      let chat = refreshed(null, newest)
      let cursor = newest.hasOlderHistory ? newest.oldestHistoryCursor : undefined
      while (cursor) {
        const above = await read(limit, cursor)
        chat = withOlder(chat, above)
        cursor = above.hasOlderHistory ? above.oldestHistoryCursor : undefined
      }
      expect([limit, readable(onScreen(chat))]).toEqual([limit, whole])
      // A phone that did not ask has the messages it always had.
      const { presentation: _presentation, ...rest } = newest
      const plain = await phone.thread({ limit })
      expect(rest).toEqual({
        ...plain,
        oldestHistoryCursor: { ...plain.oldestHistoryCursor, revision: 0 }
      })
    }
  })
})

const rowsOf = (thread: GatewayThread) => readable(onScreen(refreshed(null, thread)))

describe('a check that began above the page', () => {
  /** It asks the owner something first, then works on, and says nothing of it. */
  async function asksAbove(): Promise<number> {
    const event = asksInStore(phone.journey.items, FARES, ['Which fares?'], undefined, SUPERAGENT)
    const asking = [
      note('asks', [asksOwner(FARES, event, 'Which fares?')]),
      ...steps('check', 2),
      quiet('check')
    ]
    await writeAll([
      ...turn('check', hears('mail', 'Atlas', 'The fares are open'), asking, TOOK_FOUR),
      ...beside(note('after', [move(MAP, 'done')]))
    ])
    return event
  }

  it('shows its work for as long as it waits on the owner up there', async () => {
    const event = await asksAbove()
    const waits = [{ check: 'Worked for 4s' }, 'after']
    expect(rowsOf(await read(3))).toEqual(waits)
    answers(phone.journey.items, FARES, event, 'Winter')
    expect(rowsOf(await read(3))).toEqual(['after'])
    asksInStore(phone.journey.items, FARES, ['Which, then?'], undefined, SUPERAGENT)
    expect(rowsOf(await read(3))).toEqual(waits)
  })

  it("keeps its work where the owner's message opened it, by the name the agent gave that", async () => {
    const { chat } = phone
    const fence = chat.store.getRecord(HOME)!.lease.runtimeFence
    const sent = chat.send('Look at the tide.', undefined, { sessionId: HOME, fence })
    expect(await sent.result).toMatchObject({ ok: true })
    const { reads } = phone.journal(HOME)
    await expect.poll(async () => (await reads.submission(sent.id))?.handedOverAt).toBeDefined()
    const context = activeProviderContext(chat.store.getRecord(HOME)!)
    const threadId = context.head!.handle.nativeId
    const echo = { provider: 'codex', threadId, turnId: 'tide', ordinal: 9 } as const
    await chat.host.settleLateDispatch({
      sessionId: HOME,
      clientMessageId: sent.id,
      providerIdentity: echo
    })
    await writeAll(
      turn('tide', null, steps('tide', 4), { ...TOOK_FOUR, userItemId: agentJournalItemKey(echo) })
    )
    expect(rowsOf(await read(3))).toEqual([{ tide: 'Worked for 4s' }])
    expect(rowsOf(await read(40))).toHaveLength(2)
  })

  it('is not read again for a phone that did not ask, nor where the page has it whole', async () => {
    await asksAbove()
    const entries = vi.spyOn(phone.journal(HOME).reads, 'turnEntries')
    await phone.thread({ limit: 3 })
    await read(40)
    expect(entries).not.toHaveBeenCalled()
    await read(3)
    expect(entries).toHaveBeenCalledOnce()
  })

  it('is told of the chat as it is, when that was taken back while the rest was read', async () => {
    const { chat } = phone
    const reply = says('r', 'assistant', 'Done.').body
    await writeRigTurn(chat, HOME, 'one', [reply])
    const [two] = await writeRigTurn(chat, HOME, 'two', [reply])
    await asksAbove()
    const { reads } = phone.journal(HOME)
    const readEntries = reads.turnEntries.bind(reads)
    const entries = vi.spyOn(reads, 'turnEntries').mockImplementationOnce(async (...asked) => {
      const told = await readEntries(...asked)
      await rewindRigChat(chat, HOME, two!)
      return told
    })
    const thread = await read(3)
    expect(entries).toHaveBeenCalledOnce()
    expect(thread.messages.map(({ text }) => text)).toEqual(['Asked in one', 'Done.'])
    expect(rowsOf(thread)).toHaveLength(2)
    expect(thread.oldestHistoryCursor).toMatchObject(await reads.historyRevision())
  })
})

describe('what a phone is shown of a check whose work goes', () => {
  const byHelper = (entry: Entry): Entry => ({ ...entry, agentId: 'helper' })

  /** All the words its rows tell, each row's own and those folded into it. */
  const words = ({ messages, presentation }: GatewayThread): string[] =>
    presentation!.rows.flatMap((row) => {
      const shown = row.type !== 'row' ? undefined : 'ref' in row ? row.ref : row.inline.id
      return messages.flatMap(({ id, text, detail }) =>
        id === shown ? [text, ...(detail?.split('\n\n') ?? [])] : []
      )
    })

  it('has all that its helpers said, each once, wherever the page starts', async () => {
    const said = ['The pier has nine posts.', 'Two of them are loose.']
    const helpers = said.map((text, n) => byHelper(says(`said-${n}`, 'assistant', text)))
    const did = [...helpers, quiet('check')]
    await writeAll([
      ...asks(),
      ...turn('check', hears('mail', 'Atlas', 'The pier is drawn'), did, TOOK_FOUR)
    ])
    const told = async (limit: number) => {
      const thread = await read(limit)
      const start = thread.oldestHistoryCursor!.sequence
      return [start, words(thread).filter((text) => said.includes(text))]
    }
    // From the turn's record, with what opened it on the page above, then from that, then all of it.
    const [record, opener, whole] = [await told(2), await told(3), await told(40)]
    expect(Number(record[0])).toBe(Number(opener[0]) + 1)
    expect([record, opener, whole].map(([, texts]) => texts)).toEqual([said, said, said])
    // The newest page moves past the first of them, which the phone has from before.
    expect((await told(1))[1]).toEqual(said.slice(1))
  })

  it("has the answers to the page's own asks, however many a check at its edge asks below", async () => {
    const { items } = phone.journey
    const asked = (about: typeof FARES) =>
      asksInStore(items, about, ['Which?'], undefined, SUPERAGENT)
    const fares = asked(FARES)
    answers(items, FARES, fares, 'Winter')
    const others = Array.from({ length: 40 }, (_, n) => ({
      uid: `item-buoy-${n}`,
      number: 100 + n,
      title: `Buoy ${n}`
    }))
    const below = others.map((item) => {
      const event = asked(item)
      answers(items, item, event, 'Red')
      return note(`asks-${item.number}`, [asksOwner(item, event, 'Which?')])
    })
    await writeAll([
      ...beside(note('asks-fares', [asksOwner(FARES, fares, 'Which?')])),
      ...turn('check', hears('mail', 'Atlas', 'The buoys are out'), [step('s1'), ...below])
    ])
    const newest = await read(40)
    const proofs = vi.spyOn(items, 'askProofs')
    const above = await read(40, newest.oldestHistoryCursor)
    expect(above.presentation?.rows.find(({ id }) => id.endsWith(FARES.uid))).toMatchObject({
      type: 'answered'
    })
    const looked = proofs.mock.calls.flatMap(([{ asks: each }]) => each.map(({ uid }) => uid))
    expect(looked).toHaveLength(40)
    expect(looked[0]).toBe(FARES.uid)
  })
})

describe('what is read for a check that began above the page', () => {
  /** How many saved entries the journal gave, all in all. */
  async function entriesRead(reading: () => Promise<unknown>): Promise<number> {
    const point = vi.spyOn(JournalSqlReaderPool.prototype, 'point')
    await reading()
    const given = await Promise.all(point.mock.results.map(({ value }) => value))
    point.mockRestore()
    return JSON.stringify(given).match(/"turnScope":/g)?.length ?? 0
  }

  it.each([
    ['another chat', hears('mail', 'Atlas', 'The pier is drawn'), []],
    ['the owner', says('mail', 'user', 'Look at the pier.'), [{ late: 'Worked for 4s' }]]
  ])('is its own, however long ago %s sent what opened it', async (_who, opener, rows) => {
    const sent = await write({ provider: 'knotport', clientMessageId: opener.id }, opener)
    await writeAll(checks(40))
    await writeAll(turn('late', null, steps('late', 6), { ...TOOK_FOUR, userItemId: sent }))
    let thread!: GatewayThread
    const given = await entriesRead(async () => (thread = await read(3)))
    expect(rowsOf(thread)).toEqual(rows)
    // Its record, its steps and what opened it.
    expect(given).toBe(8)
  })

  it('is no more than one read may take, and its work stays where that is too little', async () => {
    const opener = hears('mail', 'Atlas', 'The pier is drawn')
    await writeAll(turn('long', opener, steps('long', 1_100), TOOK_FOUR))
    let thread!: GatewayThread
    const given = await entriesRead(async () => (thread = await read(3)))
    expect(given).toBeLessThanOrEqual(1_024)
    expect(rowsOf(thread)).toEqual([{ long: 'Worked for 4s' }])
  })
})
