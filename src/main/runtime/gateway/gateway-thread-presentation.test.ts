// A bot's chat read whole by a phone that asks for its presentation: what the item store proves of the
// asks, the pages above, what an older phone still gets, and who may read.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { GatewayThreadRequestSchema } from '../../../shared/gateway/gateway-network-v1'
import { makeTestBot } from '../../bots/bot.test-fixture'
import { BotItemWriteRevisions } from '../../bots/bot-item-write-revisions'
import type { BotItemsRemote } from '../../bots/bot-items-ops'
import { BotItemsStore } from '../../bots/bot-items-store'
import type { Bot } from '../../../shared/bots/bot-record-schemas'
import { testKnotportSessionId } from '../../../shared/agent-session/identity/knotport-session-address-test-fixture'
import type { SharedTaskHandoffSeed } from '../../bots/shared-task-views'
import type { KnotportRuntimeService } from '../knotport-runtime'
import type * as SharedTaskViews from '../rpc/methods/shared-task-views'
import { OrchestrationDb } from '../orchestration/db/orchestration-db'
import { planEntry, rollupEntry } from './gateway-goal-cards.test-fixture'
import { GatewayNetworkRefusal } from './gateway-network-error'
import { above, cursor, journalOf, pageOf } from './gateway-history-page.test-fixture'
import { presentationThread } from './gateway-presentation-thread.test-fixture'
import {
  answers,
  asks,
  asksInStore,
  beside,
  BOT,
  commented,
  edits,
  FARES,
  HOME,
  itemsAsReached,
  journal,
  linked,
  mail,
  MAP,
  move,
  note,
  notRun,
  runs,
  says,
  started,
  step,
  TIMES,
  turn,
  worker
} from './gateway-presentation.test-fixture'
import { drawnRows, presentationFaults } from './gateway-presentation-reading.test-fixture'
import { readGatewayThread, type GatewayThread } from './gateway-thread-reader'

const host = vi.hoisted(() => ({
  dispatch: vi.fn(),
  currentWork: vi.fn(),
  record: vi.fn(),
  allowed: vi.fn(() => true),
  workers: vi.fn(),
  olderWorkers: vi.fn(),
  handoffs: vi.fn((): SharedTaskHandoffSeed[] => []),
  revision: vi.fn(),
  journalReads: async () => journalOf(entries, host.revision)
}))
vi.mock('../rpc/dispatcher', () => ({
  RpcDispatcher: class {
    dispatch = host.dispatch
  }
}))
vi.mock('../rpc/methods/structured-sessions/structured-agent-session', () => ({
  STRUCTURED_AGENT_SESSION_METHODS: [{ name: 'agentSession.history' }]
}))
vi.mock('../rpc/methods/bots-attachments-owner', () => ({
  projectPairedHistory: (_id: string, page: unknown) => Promise.resolve(page)
}))
vi.mock('../rpc/methods/orchestration/worker/session-workers-method', () => ({
  readSessionWorkers: host.workers,
  readDispatchWorkers: host.olderWorkers
}))
vi.mock('../orchestration/addressing/session-lineage/structured-session-lineage', () => ({
  readAgentSessionRecordStore: () => ({ getRecord: host.record })
}))
vi.mock('../../native-chat/agent-session-wire/host/structured-agent-session-registry', () => ({
  getStructuredAgentSessionHost: () => host
}))
vi.mock('../rpc/methods/shared-task-views', async (original) => ({
  ...(await original<typeof SharedTaskViews>()),
  readLocalOwnerHandoffs: host.handoffs
}))
vi.mock('./gateway-bot-chat-access', () => ({ gatewayMayMessageBotChat: host.allowed }))

const HARBOR = { kind: 'bot', botId: BOT, chatId: HOME } as const

let root: string
let store: BotItemsStore
let itemWrites: BotItemWriteRevisions
let items: BotItemsRemote
/** The whole chat, oldest first; a page is the entries of it its cursor names. */
let entries: AgentJournalRenderItem[]
let live: Record<string, unknown>
let otherBots: Bot[]
let dispatches: OrchestrationDb

const bot = makeTestBot({ id: BOT, name: 'Harbor', chatSessionId: HOME })
const existingStore = vi.fn(async (): Promise<unknown> => items)

type Asks = Parameters<typeof readGatewayThread>[4] & { limit?: number }

async function read(
  { limit = 40, ...asked }: Asks = { presentationVersion: 1 },
  isCurrentOwner = () => true
): Promise<GatewayThread> {
  const runtime = {
    bots: { list: () => [bot, ...otherBots], enabled: () => true },
    botItems: { existingStore, itemWrites, chatRootOf: (id: string) => id },
    ensureStructuredAgentSessionHost: async () => {},
    getOrchestrationDb: () => dispatches
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the thread only uses the bot list, the items and the Dispatches; the session store and RPC dispatch are mocked above.
  const service = runtime as unknown as KnotportRuntimeService
  // As it arrives: what is undefined is not there.
  return JSON.parse(
    JSON.stringify(await readGatewayThread(service, HOME, limit, isCurrentOwner, asked))
  )
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'gateway-presentation-'))
  store = BotItemsStore.open(join(root, 'items.sqlite'))
  itemWrites = new BotItemWriteRevisions()
  items = itemsAsReached(() => store, itemWrites)
  existingStore.mockReset().mockImplementation(async () => items)
  live = { latestTurn: null }
  otherBots = []
  dispatches = new OrchestrationDb(':memory:')
  host.revision.mockReset().mockResolvedValue({ epoch: 'epoch-1', revision: 0 })
  host.handoffs.mockReset().mockReturnValue([])
  host.olderWorkers.mockReset().mockResolvedValue([])
  host.record.mockReset().mockReturnValue({
    location: { workspaceId: `folder:${bot.folderWorkspaceId}` }
  })
  host.allowed.mockReset().mockReturnValue(true)
  host.currentWork.mockReset().mockResolvedValue(null)
  host.workers.mockReset().mockResolvedValue([])
  host.dispatch.mockReset().mockImplementation(async ({ params }) => {
    if (params.cursor && params.cursor.epoch !== 'epoch-1') {
      return { ok: true, result: { ok: false, reset: 'epoch-changed', page: pageOf(entries) } }
    }
    const older = params.cursor
      ? entries.filter(({ sequence }) => sequence < params.cursor.sequence)
      : entries
    const page = { ...pageOf(older, params.limit), hasNewer: older.length < entries.length }
    return {
      ok: true,
      result: params.cursor
        ? { ok: true, page: { ...page, latestTurn: live.latestTurn } }
        : { ...page, ...live }
    }
  })
})

afterEach(() => {
  store.dispose()
  dispatches.close()
  rmSync(root, { recursive: true, force: true })
})

/** A morning of made-up work: two workers, two asks, a briefing, a failed run and an edit. */
function harborChat(): void {
  const fares = asksInStore(store, FARES, ['Which fares?', 'From which day?'])
  answers(store, FARES, fares, 'Which fares? \u2192 Winter\nFrom which day? \u2192 Monday')
  const piers = asksInStore(store, MAP, ['Name the new pier?', 'Show the old one?'])
  answers(store, MAP, piers, 'Name the new pier? \u2192 East quay')
  const quiet = (id: string) => says(id, 'assistant', 'NO_REPLY')
  entries = journal(
    1,
    turn('turn-plan', [
      says('ask-plan', 'user', 'Get the map and the timetable ready for Monday.'),
      says('reply-plan', 'assistant', 'Two workers are on it.')
    ]),
    beside(
      started('start-atlas', 'Atlas', 'Draw the map'),
      linked('link-atlas', 'Atlas', MAP),
      started('start-birch', 'Birch', 'List the ferries'),
      linked('link-birch', 'Birch', TIMES)
    ),
    turn('turn-atlas-1', [
      mail('mail-atlas-1', 'Atlas', 'The west side is drawn'),
      step('step-atlas-1'),
      quiet('quiet-atlas-1')
    ]),
    turn('turn-birch-1', [
      mail('mail-birch-1', 'Birch', 'Morning ferries are listed'),
      step('step-birch-1'),
      quiet('quiet-birch-1')
    ]),
    beside(note('note-fares', [asks({ ...FARES }, fares, '1. Which fares?\n2. From which day?')])),
    turn('turn-atlas-2', [
      mail('mail-atlas-2', 'Atlas', 'The map is done'),
      quiet('quiet-atlas-2')
    ]),
    beside(
      note('note-map', [asks({ ...MAP }, piers, '1. Name the new pier?\n2. Show the old one?')])
    ),
    [rollupEntry({ botId: BOT })],
    beside(
      note('note-times', [move(TIMES, 'done', 'Checked against the notice board')]),
      note('note-comment', [commented(TIMES, 'Winter times start later.', 'done')])
    ),
    turn('turn-tide', [runs('run-tide'), step('step-tide'), quiet('quiet-tide')]),
    beside(notRun('run-tide-failed')),
    turn('turn-edit', [mail('mail-birch-2', 'Birch', 'Rename the pier too'), edits('edit-quay')]),
    [planEntry({ botId: BOT })],
    turn('turn-last', [
      mail('mail-atlas-3', 'Atlas', 'Can I print it?'),
      says('progress-last', 'assistant', 'Looking at the printer.'),
      step('step-last'),
      says('reply-last', 'assistant', 'It prints on Monday.')
    ])
  )
  host.workers.mockResolvedValue([
    worker('Atlas', {
      state: 'completed',
      startedAt: 1_800_000_004_000,
      settledAt: 1_800_000_034_000,
      summary: 'Six piers drawn'
    }),
    worker('Birch')
  ])
}

const asksOf = ({
  schemaVersion: _version,
  conversationId: _id,
  ...rest
}: Asks &
  object & {
    schemaVersion?: number
    conversationId?: string
  }): Asks => rest

describe("the chat a phone's own tests read", () => {
  const { request, response, olderRequest, olderResponse, legacyRequest, legacyResponse } =
    presentationThread

  it('gets the newest page and the one above it, each with its presentation', async () => {
    harborChat()
    expect(await read(asksOf(request))).toEqual(response)
    expect(await read(asksOf(olderRequest))).toEqual(olderResponse)
    expect(olderRequest.before).toEqual(response.oldestHistoryCursor)
    for (const asked of [request, olderRequest, legacyRequest]) {
      expect(GatewayThreadRequestSchema.parse(asked)).toEqual(asked)
    }
  })

  it('draws as the file says', () => {
    expect(drawnRows(response.presentation!)).toEqual(presentationThread.drawn)
    expect(
      drawnRows({ rows: [...olderResponse.presentation!.rows, ...response.presentation!.rows] })
    ).toEqual(presentationThread.joined)
    for (const { messages, presentation } of [response, olderResponse]) {
      expect(presentationFaults(messages, presentation)).toEqual([])
    }
    for (const { why, presentation } of presentationThread.unusable) {
      expect([why, presentationFaults(response.messages, presentation).length > 0]).toEqual([
        why,
        true
      ])
    }
  })

  it('leaves a phone that did not ask the answer it always had, to the byte', async () => {
    harborChat()
    const thread = await read(asksOf(legacyRequest))
    expect(JSON.stringify(thread)).toBe(JSON.stringify(legacyResponse))
    expect(Object.keys(thread)).not.toContain('presentation')
    expect(existingStore).not.toHaveBeenCalled()
    // Asking adds the presentation and what a page above is asked for with, and changes nothing beside.
    const { presentation: _presentation, ...rest } = await read({ presentationVersion: 1 })
    const plain = await read({})
    expect(Object.keys(plain.oldestHistoryCursor!)).toEqual(['epoch', 'sequence'])
    expect(rest).toEqual({
      ...plain,
      oldestHistoryCursor: { ...plain.oldestHistoryCursor, revision: 0 }
    })
  })
})

describe('an ask', () => {
  const page = (event: number) =>
    journal(
      1,
      beside(note('n1', [move(MAP, 'working')]), note('q', [asks(FARES, event, 'Which fares?')]))
    )
  const drawsAs = async () => (await read()).presentation!.rows.at(-1)!.type

  it('is answered once every question of it is', async () => {
    const ask = asksInStore(store, FARES, ['Which fares?', 'From which day?'])
    entries = page(ask)
    expect(await drawsAs()).toBe('row')
    answers(store, FARES, ask, 'Which fares? \u2192 Winter')
    expect(await drawsAs()).toBe('row')
    answers(store, FARES, ask, 'From which day? \u2192 Monday')
    expect(await drawsAs()).toBe('answered')
  })

  it('stays a card when a question was skipped, or asked again', async () => {
    const ask = asksInStore(store, FARES, ['Which fares?', 'From which day?'])
    entries = page(ask)
    answers(store, FARES, ask, 'Which fares? \u2192 Winter', [0, 1])
    expect(await drawsAs()).toBe('row')
    asksInStore(store, FARES, ['Which fares, then?'])
    expect(await drawsAs()).toBe('row')
  })

  it("stays a card when its item is a teammate's, another bot's or gone", async () => {
    const theirs = asksInStore(store, FARES, ['Which fares?'], ['account-teammate'])
    answers(store, FARES, theirs, 'Winter')
    entries = page(theirs)
    expect(await drawsAs()).toBe('row')
    const other = asksInStore(store, TIMES, ['Which day?'])
    answers(store, TIMES, other, 'Monday')
    entries = journal(1, beside(note('q', [asks(TIMES, other, 'Which day?')])))
    expect(await drawsAs()).toBe('answered')
    const others = { botId: 'bot-other', name: 'Other' }
    entries = journal(1, beside(note('q', [asks(TIMES, other, 'Which day?')], 'bot', others)))
    expect(await drawsAs()).toBe('row')
    entries = journal(1, beside(note('q', [asks({ ...MAP, uid: 'item-gone' }, 3, 'Which?')])))
    expect(await drawsAs()).toBe('row')
  })

  it("is answered on another bot's item only when that bot works on this computer", async () => {
    const theirs = makeTestBot({ id: 'bot-other', name: 'Other' })
    const ask = asksInStore(store, TIMES, ['Which day?'], undefined, theirs.id)
    answers(store, TIMES, ask, 'Monday')
    const owner = { botId: theirs.id, name: theirs.name }
    entries = journal(1, beside(note('q', [asks(TIMES, ask, 'Which day?')], 'bot', owner)))
    otherBots = [theirs]
    expect(await drawsAs()).toBe('answered')
    otherBots = [{ ...theirs, remoteBot: { provider: 'openai-dots' } }]
    expect(await drawsAs()).toBe('row')
    otherBots = []
    expect(await drawsAs()).toBe('row')
  })

  it('is looked up only when it is among the newest forty, and before any item is read', async () => {
    const asked = Array.from({ length: 41 }, (_, index) => ({ ...FARES, uid: `item-${index}` }))
    entries = journal(
      1,
      beside(
        ...asked.map((item) => {
          const ask = asksInStore(store, item, ['Which fares?'])
          answers(store, item, ask, 'Winter')
          return note(`q-${item.uid}`, [asks(item, ask, 'Which fares?')])
        })
      )
    )
    const looked = vi.spyOn(store, 'askProofs')
    const whole = vi.spyOn(store, 'viewRows')
    const shared = vi.spyOn(store, 'sharedTaskViews')
    const { rows } = (await read({ presentationVersion: 1, limit: 80 })).presentation!
    expect(rows.map(({ type }) => type)).toEqual(['row', ...asked.slice(1).map(() => 'answered')])
    expect(looked.mock.calls.map(([query]) => query.asks.map(({ uid }) => uid))).toEqual([
      asked
        .slice(1)
        .map(({ uid }) => uid)
        .toReversed()
    ])
    expect(whole).not.toHaveBeenCalled()
    expect(shared).not.toHaveBeenCalled()
  })

  const OTHER = makeTestBot({ id: 'bot-other', name: 'Other' })
  const CHANGES: [string, () => unknown][] = [
    [
      'asked again',
      () => {
        const ask = { questions: [{ prompt: 'Which fares, then?', options: [] }] }
        return items.set(FARES.uid, { status: 'needs_you', ask }, HARBOR, 1)
      }
    ],
    [
      'given to another bot',
      () =>
        items.reassign(
          FARES.uid,
          {
            kind: 'bot',
            botId: OTHER.id,
            name: OTHER.name,
            chatId: 'home-other',
            source: { kind: 'home', title: 'Home Chat' }
          },
          { kind: 'owner' },
          { fromBotName: 'Harbor' }
        )
    ],
    ['written on', () => items.comment(FARES.uid, 'Looking.', HARBOR, [], 1)]
  ]
  /** A page that asks about an item, which was answered. */
  function answeredPage(): void {
    otherBots = [OTHER]
    const ask = asksInStore(store, FARES, ['Which fares?'])
    answers(store, FARES, ask, 'Winter')
    entries = page(ask)
  }

  it.each(CHANGES)('stays a card when its item was %s while it was read', async (_what, change) => {
    answeredPage()
    expect(await drawsAs()).toBe('answered')
    const proofs = store.askProofs.bind(store)
    vi.spyOn(store, 'askProofs').mockImplementationOnce((query) => {
      const proven = proofs(query)
      expect(proven.answered).toHaveLength(1)
      void change()
      return proven
    })
    expect(await drawsAs()).toBe('row')
  })

  /** What happens while the chat's revision is read the last time, once everything else was. */
  const atTheLastRead = (change: () => unknown): void => {
    const current = { epoch: 'epoch-1', revision: 0 }
    host.revision
      .mockReset()
      .mockResolvedValue(current)
      .mockResolvedValueOnce(current)
      .mockImplementationOnce(async () => {
        await change()
        return current
      })
  }

  it.each([
    ...CHANGES,
    [
      'taken off this computer',
      () => (otherBots = [{ ...OTHER, remoteBot: { provider: 'openai-dots' } }])
    ] satisfies [string, () => unknown]
  ])('stays a card when its item was %s after all was read', async (what, change) => {
    answeredPage()
    if (what === 'taken off this computer') {
      const ask = asksInStore(store, TIMES, ['Which day?'], undefined, OTHER.id)
      answers(store, TIMES, ask, 'Monday')
      const owner = { botId: OTHER.id, name: OTHER.name }
      entries = journal(1, beside(note('q', [asks(TIMES, ask, 'Which day?')], 'bot', owner)))
    }
    const standings = vi.spyOn(store, 'ownerItemStandings')
    atTheLastRead(() => {
      expect(standings).toHaveBeenCalledOnce()
      return change()
    })
    const thread = await read()
    expect(thread.presentation!.rows.at(-1)!.type).toBe('row')
    expect(presentationFaults(thread.messages, thread.presentation)).toEqual([])
    expect(host.dispatch).toHaveBeenCalledOnce()
  })

  it('stays answered when only other items were written on meanwhile', async () => {
    answeredPage()
    asksInStore(store, TIMES, ['Which day?'])
    atTheLastRead(() => items.comment(TIMES.uid, 'Looking.', HARBOR, [], 1))
    expect(await drawsAs()).toBe('answered')
  })

  it("stays beside the one its item carries for another bot's, each told by its own item", async () => {
    otherBots = [OTHER]
    const own = asksInStore(store, MAP, ['Which piers?'])
    const carried = asksInStore(store, TIMES, ['Which signs?'], undefined, OTHER.id)
    answers(store, TIMES, carried, 'The blue ones')
    entries = journal(
      1,
      beside(
        note('q1', [asks(MAP, own, 'Which piers?')]),
        note('q2', [asks(MAP, carried, 'Which signs?')])
      )
    )
    const drawn = async () => (await read()).presentation!.rows.map(({ type }) => type)
    // Nothing says it was handed over yet: whose ask it is can't be told, so neither goes.
    expect(await drawn()).toEqual(['row', 'row'])
    host.handoffs.mockReturnValue([
      { originUid: TIMES.uid, mirrorUid: MAP.uid, mirrorBotId: BOT, mirrorChatId: HOME }
    ])
    expect(await drawn()).toEqual(['row', 'answered'])
    // No longer once its bot is paused meanwhile.
    atTheLastRead(() => {
      otherBots = [{ ...OTHER, paused: true }]
    })
    expect(await drawn()).toEqual(['row', 'row'])
  })

  it.each<[string, Bot[]]>([
    ['is gone', []],
    ['has left this computer', [{ ...OTHER, remoteBot: { provider: 'openai-dots' } }]]
  ])('stays beside a newer one of the same item when its bot %s', async (_what, bots) => {
    const [first, second] = [MAP, TIMES].map((item) =>
      asksInStore(store, item, ['Which signs?'], undefined, OTHER.id)
    )
    const named = (id: string, event: number) =>
      note(id, [asks(MAP, event, 'Which signs?')], 'bot', { botId: OTHER.id, name: OTHER.name })
    entries = journal(1, beside(named('q1', first!), named('q2', second!)))
    otherBots = bots
    const { rows, omitted } = (await read()).presentation!
    expect(rows.map(({ id, type }) => [id, type])).toEqual([
      ['q1:item-map', 'row'],
      ['q2:item-map', 'row']
    ])
    expect(omitted).toEqual([])
  })

  it("stays a card when its item can't be read, and the chat still reads", async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const ask = asksInStore(store, FARES, ['Which fares?'])
    answers(store, FARES, ask, 'Winter')
    entries = page(ask)
    existingStore.mockRejectedValue(new Error('closed at /private/items'))
    expect(await drawsAs()).toBe('row')
    expect(warn.mock.calls.flat().join(' ')).not.toContain('/private')
    warn.mockRestore()
  })
})

describe('a page above', () => {
  it('tells nothing of the chat as it is now but whether it runs', async () => {
    harborChat()
    host.record.mockReturnValue({ ...host.record(), lastTurn: { state: 'open' } })
    host.currentWork.mockResolvedValue({
      activeTurn: () => ({
        item: {
          itemId: 'turn-now',
          observedAt: 1,
          body: { kind: 'turn', turnId: 'now', state: 'running' }
        }
      }),
      cursor: { epoch: 'epoch-1' }
    })
    live = {
      latestTurn: null,
      fence: 4,
      queuePause: null,
      queuedMessages: [
        {
          messageId: 'queued',
          position: 1,
          state: 'waiting',
          body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text: 'And then?' }] }
        }
      ]
    }
    const newest = await read({ presentationVersion: 1, limit: 12 })
    expect(newest).toMatchObject({
      running: true,
      activeTurn: { itemId: 'turn-now' },
      queuedMessages: [{ id: 'queued' }],
      fence: 4,
      hasOlderHistory: true
    })
    const before = above(newest.oldestHistoryCursor!.sequence)
    expect(newest.oldestHistoryCursor).toEqual(before)
    const upper = await read({ presentationVersion: 1, limit: 12, before })
    expect(host.dispatch.mock.lastCall![0].params).toEqual({
      sessionId: HOME,
      direction: 'before',
      // The host's own route takes the cursor it gave.
      cursor: cursor(before.sequence),
      limit: 12
    })
    expect(upper).toMatchObject({ before, running: true })
    expect(Object.keys(upper).toSorted()).toEqual([
      'activityVersion',
      'before',
      'conversationId',
      'hasOlderHistory',
      'messages',
      'oldestHistoryCursor',
      'presentation',
      'running'
    ])
  })

  it('reads to the top without a row twice or one missing', async () => {
    harborChat()
    const pages: GatewayThread[] = []
    let before: Asks['before']
    do {
      const page = await read({ presentationVersion: 1, goalCardsVersion: 1, limit: 7, before })
      expect(presentationFaults(page.messages, page.presentation)).toEqual([])
      pages.unshift(page)
      before = page.hasOlderHistory ? above(page.oldestHistoryCursor!.sequence) : undefined
    } while (before)
    expect(pages.length).toBeGreaterThan(4)
    const sources = pages.flatMap(({ presentation }) =>
      presentation!.rows.flatMap(({ sourceIds }) => sourceIds)
    )
    expect(new Set(sources).size).toBe(sources.length)
    const whole = (await read({ presentationVersion: 1, goalCardsVersion: 1, limit: 80 }))
      .presentation!
    // A page that can't see how a turn began or ended may show its work; none may lose a row.
    expect(
      whole.rows.flatMap(({ sourceIds }) => sourceIds).filter((id) => !sources.includes(id))
    ).toEqual([])
  })

  it('leaves the newest turn to the newest page, however many pages it covers', async () => {
    entries = journal(
      1,
      turn('turn-long', [
        says('ask-long', 'user', 'Check every pier.'),
        ...Array.from({ length: 12 }, (_, index) => step(`step-${index}`))
      ])
    )
    const { itemId, observedAt, body } = entries.find((entry) => entry.itemId === 'turn-long')!
    live = { latestTurn: { itemId, observedAt, turn: body } }
    const ids = async (before?: Asks['before']) =>
      (await read({ presentationVersion: 1, limit: 4, before })).messages.map(({ id }) => id)
    expect(await ids()).toEqual(['turn-long'])
    expect(await ids(above(11))).toEqual([])
  })

  it('tells how a worker ended only where it did, but a failed one wherever it may be last', async () => {
    harborChat()
    const older = { presentationVersion: 1, before: above(14) } as const
    const ends = async (asked: Asks) =>
      (await read(asked)).presentation!.rows.flatMap((row) =>
        row.type === 'update' && row.update.outcome ? [row.id] : []
      )
    expect(await ends(older)).toEqual([])
    expect(await ends({ presentationVersion: 1 })).toEqual(['mail-atlas-3'])
    const settledAt = 1_800_000_034_000
    host.workers.mockResolvedValue([worker('Atlas', { state: 'failed', settledAt })])
    expect((await read(older)).presentation!.rows).toContainEqual(
      expect.objectContaining({ id: 'mail-atlas-1', type: 'row' })
    )
  })

  it('is refused once the chat was written anew, rather than given the newest page', async () => {
    harborChat()
    const refused = async (before: Asks['before']) =>
      expect(read({ presentationVersion: 1, before })).rejects.toMatchObject({
        code: 'gateway_cursor_expired'
      })
    await refused({ epoch: 'epoch-0', sequence: 9, revision: 0 })
    // Rewound since, which this chat's own epoch and sequence don't tell.
    host.revision.mockResolvedValue({ epoch: 'epoch-1', revision: 30 })
    await refused(above(9))
    expect(await read({ presentationVersion: 1, before: above(9, 30) })).toHaveProperty('before')
    // The host's own route is the last to say.
    host.revision.mockResolvedValue({ epoch: 'epoch-0', revision: 0 })
    await refused({ epoch: 'epoch-0', sequence: 9, revision: 0 })
  })

  let rewound = 100
  const rewindsOnRead = (times = 1) => {
    const history = host.dispatch.getMockImplementation()!
    for (let time = 0; time < times; time += 1) {
      host.dispatch.mockImplementationOnce(async (request) => {
        const page = await history(request)
        rewound += 1
        host.revision.mockResolvedValue({ epoch: 'epoch-1', revision: rewound })
        return page
      })
    }
  }

  it('is refused when the chat was rewound while it was read', async () => {
    harborChat()
    rewindsOnRead()
    await expect(read({ presentationVersion: 1, before: above(14) })).rejects.toMatchObject({
      code: 'gateway_cursor_expired'
    })
    // Where its copy ended moved, too.
    host.revision.mockResolvedValue({ epoch: 'epoch-1', revision: 0 })
    const record = host.record()
    const history = host.dispatch.getMockImplementation()!
    host.dispatch.mockImplementationOnce(async (request) => {
      host.record.mockReturnValue({ ...record, forkedFrom: { childBoundary: { kind: 'start' } } })
      return history(request)
    })
    await expect(read({ presentationVersion: 1, before: above(14) })).rejects.toMatchObject({
      code: 'gateway_cursor_expired'
    })
  })

  it('reads the newest page again when the chat was rewound meanwhile, a few times at most', async () => {
    harborChat()
    rewindsOnRead()
    const { oldestHistoryCursor } = await read()
    expect(oldestHistoryCursor).toMatchObject({ revision: rewound })
    expect(host.dispatch).toHaveBeenCalledTimes(2)
    host.dispatch.mockClear()
    rewindsOnRead(9)
    await expect(read()).rejects.toThrow('rewound')
    expect(host.dispatch).toHaveBeenCalledTimes(3)
    // Without the presentation it is read once, as it always was.
    host.dispatch.mockClear()
    host.revision.mockClear()
    await read({})
    expect([host.dispatch, host.revision].map(({ mock }) => mock.calls.length)).toEqual([1, 0])
  })
})

describe('a worker the chat started long ago', () => {
  const CHAT = testKnotportSessionId(HOME)
  const WORKERS = 51

  /** The first of `WORKERS` workers' last mail, between two updates. */
  function lastReport(): string {
    const [first] = Array.from({ length: WORKERS }, (_, index) => {
      const run = dispatches.createRun({
        objective: 'o',
        coordinatorHandle: null,
        coordinatorPaneKey: null
      })
      return dispatches.createDispatchContext({
        taskId: dispatches.createTask({ runId: run.id, spec: 'Draw the map' }).id,
        assigneeHandle: index === 0 ? 'chat_Atlas' : `chat_${index}`,
        creator: { kind: 'terminal', handle: 'coord', knotportSessionId: CHAT },
        maxDepth: 4
      }).id
    })
    dispatches.db
      .prepare('UPDATE dispatch_contexts SET creator_knotport_session_id = ?, dispatched_at = ?')
      .run(HOME, '2027-01-15 07:00:00')
    entries = journal(
      1,
      beside(note('n1', [move(MAP, 'working')]), note('n2', [move(TIMES, 'working')])),
      beside(mail('report', 'Atlas', 'The ink ran out'), note('n3', [move(MAP, 'waiting')]))
    )
    entries.push(...journal(entries.length + 1, beside(note('n4', [move(TIMES, 'done')]))))
    host.workers.mockImplementation(async () =>
      dispatches
        .listDispatchIdsCreatedBySession(HOME, 50)
        .map((dispatchId, index) =>
          worker(`Other-${index}`, { dispatchId, state: 'completed', settledAt: 1 })
        )
    )
    return first!
  }
  const older = (): Asks => ({ presentationVersion: 1, before: above(entries.at(-1)!.sequence) })
  const endedAs = (dispatchId: string, state: 'failed' | 'completed') =>
    host.olderWorkers.mockResolvedValue([
      worker('Atlas', { dispatchId, state, settledAt: 1_800_000_002_000 })
    ])
  const drawn = async (asked: Asks) => drawnRows((await read(asked)).presentation!)
  const APART = [
    { fold: ['n1:item-map', 'n2:item-times'] },
    { row: 'report' },
    { row: 'n3:item-map' }
  ]

  it('is looked up by its mail, so its failure stays in sight', async () => {
    const dispatchId = lastReport()
    endedAs(dispatchId, 'failed')
    expect(await drawn(older())).toEqual(APART)
    expect(host.olderWorkers.mock.lastCall![1]).toEqual([dispatchId])
    expect((await read(older())).presentation!.rows).toContainEqual(
      expect.objectContaining({
        id: 'report',
        inline: expect.objectContaining({
          updates: [expect.objectContaining({ outcome: 'failure' })]
        })
      })
    )
    endedAs(dispatchId, 'completed')
    expect(await drawn(older())).toEqual([
      { fold: ['n1:item-map', 'n2:item-times', 'report', 'n3:item-map'] }
    ])
  })

  it('keeps its mail in sight when nobody can say how it ended', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    lastReport()
    expect(await drawn(older())).toEqual(APART)
    host.olderWorkers.mockRejectedValue(new Error('locked at /private/work'))
    expect(await drawn(older())).toEqual(APART)
    host.workers.mockRejectedValue(new Error('locked at /private/work'))
    expect(await drawn(older())).toEqual(APART)
    expect(warn.mock.calls.flat().join(' ')).not.toContain('/private')
    warn.mockRestore()
  })
})

describe('who may read', () => {
  it('gives nothing once the grant is taken back while the asks are read', async () => {
    harborChat()
    let granted = true
    existingStore.mockImplementation(async () => {
      granted = false
      return items
    })
    await expect(read({ presentationVersion: 1 }, () => granted)).rejects.toThrow(
      GatewayNetworkRefusal
    )
  })

  it("gives nothing once the chat is someone else's, or is gone, by then", async () => {
    harborChat()
    existingStore.mockImplementation(async () => {
      host.allowed.mockReturnValue(false)
      return items
    })
    await expect(read()).rejects.toMatchObject({ code: 'gateway_forbidden' })
    host.allowed.mockReturnValue(true)
    existingStore.mockImplementation(async () => {
      host.record.mockReturnValue(undefined)
      return items
    })
    await expect(read()).rejects.toMatchObject({ code: 'gateway_forbidden' })
  })

  it('reads no item once the grant is taken back while the chat is read', async () => {
    harborChat()
    const history = host.dispatch.getMockImplementation()!
    let granted = true
    const looked = vi.spyOn(store, 'askProofs')
    const during = (change: () => void) =>
      host.dispatch.mockImplementationOnce(async (request) => {
        change()
        return history(request)
      })
    during(() => {
      granted = false
    })
    await expect(read({ presentationVersion: 1 }, () => granted)).rejects.toMatchObject({
      code: 'gateway_forbidden'
    })
    during(() => host.allowed.mockReturnValue(false))
    await expect(read()).rejects.toMatchObject({ code: 'gateway_forbidden' })
    expect(existingStore).not.toHaveBeenCalled()
    // Nor when it is taken back while the store opens.
    host.allowed.mockReturnValue(true)
    existingStore.mockImplementation(async () => {
      host.allowed.mockReturnValue(false)
      return items
    })
    await expect(read()).rejects.toMatchObject({ code: 'gateway_forbidden' })
    expect(looked).not.toHaveBeenCalled()
  })

  it('reads no item once the grant is taken back while what reads them loads', async () => {
    harborChat()
    const views = await import('../rpc/methods/shared-task-views')
    const looked = vi.spyOn(store, 'askProofs')
    let loads = 0
    vi.doMock('../rpc/methods/shared-task-views', async () => {
      loads += 1
      host.allowed.mockReturnValue(false)
      return { ...views }
    })
    await expect(read()).rejects.toMatchObject({ code: 'gateway_forbidden' })
    expect(loads).toBe(1)
    expect(host.handoffs).not.toHaveBeenCalled()
    expect(looked).not.toHaveBeenCalled()
  })

  it('gives nothing once another bot has the chat', async () => {
    harborChat()
    const next = makeTestBot({ id: 'bot-next', name: 'Next', folderWorkspaceId: 'folder-next' })
    otherBots = [next]
    existingStore.mockImplementation(async () => {
      host.record.mockReturnValue({ location: { workspaceId: `folder:${next.folderWorkspaceId}` } })
      return items
    })
    await expect(read()).rejects.toMatchObject({ code: 'gateway_forbidden' })
  })
})
