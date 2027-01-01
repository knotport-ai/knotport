// What a phone that asks for the presentation draws of a page: arrival order, what folds, what stays in
// sight and what goes. Read from the entries alone; `gateway-thread-presentation.test.ts` reads chats.
import { expect, it } from 'vitest'
import { testKnotportSessionId } from '../../../shared/agent-session/identity/knotport-session-address-test-fixture'
import { agentJournalSubmissionKey } from '../../../shared/agent-session/journal/agent-session-journal-item-key'
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import type { AgentMessageSender } from '../../../shared/agent-session/journal/agent-session-message-source'
import {
  workerReportNoteBody,
  workerReportNoteClientMessageId
} from '../../../shared/bots/bot-worker-report-note'
import type { BotDecisionHandoff } from '../../../shared/native-chat/transcript/bot-chat/native-chat-bot-chat-rows'
import type { AgentSessionLatestTurn } from '../../../shared/agent-session/agent-session-wire'
import type { OrchestrationSessionWorker } from '../../../shared/orchestration-session-workers'
import { gatewayRowAsksOwner, tellGatewayPageAsks } from './gateway-answered-asks'
import { CHIEF, planEntry, rollupEntry } from './gateway-goal-cards.test-fixture'
import { gatewayPageCards } from './gateway-page-cards'
import { gatewaySplitTurn } from './gateway-page-turns'
import { gatewayWorkerRows } from './gateway-page-workers'
import { gatewayPresentation } from './gateway-presentation'
import {
  asks,
  batch,
  beside,
  BOT,
  commented,
  edits,
  FARES,
  journal,
  linked,
  mail,
  MAP,
  move,
  note,
  notRun,
  runs,
  saved,
  says,
  started,
  step,
  TIMES,
  toolAdded,
  turn,
  worker,
  type Entry
} from './gateway-presentation.test-fixture'
import { drawnRows, presentationFaults } from './gateway-presentation-reading.test-fixture'
import { gatewaySilentTurns } from './gateway-silent-turns'
import { withGatewayStatusGroups } from './gateway-status-groups'
import { readVisibleThread } from './gateway-visible-thread'

type Known = {
  workers?: OrchestrationSessionWorker[]
  /** Items whose asks are all proven answered. */
  answered?: string[]
  handoffs?: BotDecisionHandoff[]
  /** Asks nothing says which item asks them. */
  unplaced?: string[]
  latestTurn?: AgentSessionLatestTurn
  /** The page has more below it. */
  hasNewer?: boolean
}

function present(
  items: AgentJournalRenderItem[],
  {
    workers = [worker('Atlas'), worker('Birch')],
    answered = [],
    handoffs = [],
    unplaced = [],
    latestTurn,
    hasNewer = false
  }: Known = {}
) {
  const cards = gatewayPageCards(items)
  const asked = tellGatewayPageAsks(cards, BOT, {
    handoffs,
    isByNamed: ({ questionId }) => !unplaced.includes(questionId),
    isAnswered: ({ uid }) => answered.includes(uid)
  })
  const silentTurns = gatewaySilentTurns({ items, submissions: [], latestTurn, hasNewer }, (row) =>
    gatewayRowAsksOwner(asked, row)
  )
  const visible = readVisibleThread(
    items,
    latestTurn,
    { botId: CHIEF, inherited: new Set() },
    gatewaySplitTurn(items, latestTurn, hasNewer)
  )
  const presentation = gatewayPresentation({
    items,
    cards,
    visible,
    asks: asked,
    silentTurns,
    ...gatewayWorkerRows(cards.messages, workers, { overflow: new Set(), allRead: true })
  })!
  const messages = withGatewayStatusGroups(visible.rows, items, workers, cards)
  expect(presentationFaults(messages, presentation)).toEqual([])
  return { ...presentation, messages, drawn: drawnRows(presentation) }
}

/** As a host that doesn't say yet which turn an entry is of keeps it. */
const unscoped = (items: AgentJournalRenderItem[]): AgentJournalRenderItem[] =>
  items.map(({ turnScope: _scope, ...item }) => item)

/** A chat that opens with a person's turn, so no later one is the page's first. */
const chat = (...parts: AgentJournalRenderItem[][]) =>
  journal(
    1,
    turn('t-ask', [says('ask', 'user', 'Get both ready.'), says('ok', 'assistant', 'On it.')]),
    ...parts
  )
const OPENS = [{ row: 'ask' }, { row: 't-ask' }, { row: 'ok' }]
const quiet = (id: string) => says(id, 'assistant', 'NO_REPLY')
/** What a host leaves of something too long to keep or send whole. */
const CUT = { head: '', byteLength: 90_000, digest: 'x', truncated: true }

it('folds updates of several items together, in the order they came', () => {
  const { drawn, rows, messages } = present(
    chat(
      beside(
        started('start-a', 'Atlas', 'Draw the map'),
        linked('link-a', 'Atlas', MAP),
        started('start-b', 'Birch', 'List the ferries'),
        linked('link-b', 'Birch', TIMES)
      ),
      turn('t-a', [mail('mail-a', 'Atlas', 'Piers are drawn'), step('s-a'), quiet('q-a')]),
      turn('t-b', [mail('mail-b', 'Birch', 'All ferries listed'), quiet('q-b')]),
      beside(note('done-a', [move(MAP, 'done', 'Checked twice')]))
    ),
    {
      workers: [
        worker('Atlas', { state: 'completed', settledAt: 65_000, summary: 'Six piers drawn' }),
        worker('Birch')
      ]
    }
  )
  expect(drawn).toEqual([
    ...OPENS,
    { fold: ['start-a', 'start-b', 'mail-a', 'mail-b', 'done-a:item-map'] }
  ])
  // Each keeps its own item, source and way there.
  expect(rows.slice(3)).toMatchObject([
    { itemUID: MAP.uid, update: { action: 'started', name: 'Atlas', agent: 'codex' } },
    { itemUID: TIMES.uid, itemTitle: TIMES.title, update: { name: 'Birch' } },
    {
      itemUID: MAP.uid,
      itemNumber: 11,
      update: {
        action: 'reported',
        text: 'Piers are drawn',
        conversationId: 'session_Atlas',
        outcome: 'success',
        durationMs: 65_000,
        workerSummary: 'Six piers drawn'
      }
    },
    { itemUID: TIMES.uid, update: { action: 'reported', text: 'All ferries listed' } },
    { itemUID: MAP.uid, update: { action: 'status', status: 'done', text: 'Checked twice' } }
  ])
  // The rows by item, for a phone that draws those, tell them apart as before.
  expect(messages.filter(({ kind }) => kind === 'update_group')).toHaveLength(2)
})

it("keeps a worker's report Knotport posted in sight, and ends the fold there", () => {
  const posted = agentJournalSubmissionKey(workerReportNoteClientMessageId('mail-a'))
  const body = workerReportNoteBody({
    messageId: 'mail-a',
    worker: 'Atlas',
    agent: 'codex',
    outcome: 'finished',
    report: 'Six piers drawn',
    at: 15
  })
  const { drawn, messages } = present(
    chat(
      beside(note('n1', [move(MAP, 'working')]), note('n2', [move(TIMES, 'working')])),
      beside({ id: posted, body }),
      beside(note('n3', [move(MAP, 'done')]), note('n4', [move(TIMES, 'done')]))
    )
  )
  expect(drawn).toEqual([
    ...OPENS,
    { fold: ['n1:item-map', 'n2:item-times'] },
    { row: posted },
    { fold: ['n3:item-map', 'n4:item-times'] }
  ])
  expect(messages.find(({ id }) => id === posted)).toMatchObject({
    kind: 'bot_reply',
    text: 'Report from Atlas · finished\n\nSix piers drawn'
  })
})

it('ends a fold at whatever stays in sight, and leaves a lone update alone', () => {
  const { drawn } = present(
    chat(
      beside(note('n1', [move(MAP, 'working')]), note('n2', [move(TIMES, 'working')])),
      turn('t-say', [
        mail('m1', 'Atlas', 'Which pier is new?'),
        says('reply', 'assistant', 'Six.')
      ]),
      beside(note('n3', [move(MAP, 'done')]))
    )
  )
  expect(drawn).toEqual([
    ...OPENS,
    { fold: ['n1:item-map', 'n2:item-times', 'm1'] },
    { row: 't-say' },
    { row: 'reply' },
    { row: 'n3:item-map' }
  ])
})

it('never folds a goal card, and starts a new fold below it', () => {
  const rollup = rollupEntry()
  const plan = planEntry()
  const { drawn, rows } = present(
    chat(
      beside(note('n1', [move(MAP, 'working')]), note('n2', [move(TIMES, 'working')])),
      [rollup],
      beside(note('n3', [move(MAP, 'done')])),
      [plan],
      beside(note('n4', [move(TIMES, 'done')]))
    )
  )
  expect(drawn).toEqual([
    ...OPENS,
    { fold: ['n1:item-map', 'n2:item-times'] },
    { row: rollup.itemId },
    { row: 'n3:item-map' },
    { row: plan.itemId },
    { row: 'n4:item-times' }
  ])
  expect(rows).toContainEqual({
    id: plan.itemId,
    type: 'row',
    sourceIds: [plan.itemId],
    ref: plan.itemId
  })
})

it('shows an ask as answered only when all of it is, and folds it with the updates', () => {
  const page = chat(
    beside(
      note('n1', [move(MAP, 'working')]),
      note('q-fares', [asks(FARES, 4, 'Which fares go on @/Users/someone/plans/fares.md ?')]),
      note('n2', [move(TIMES, 'working')])
    )
  )
  const answered = present(page, { answered: [FARES.uid] })
  expect(answered.drawn.at(-1)).toEqual({
    fold: ['n1:item-map', 'q-fares:item-fares', 'n2:item-times']
  })
  expect(answered.rows.find(({ type }) => type === 'answered')).toMatchObject({
    sourceIds: ['q-fares:item-fares'],
    asks: [
      {
        ownerBotId: BOT,
        uid: FARES.uid,
        questionId: 'e4',
        number: 13,
        question: 'Which fares go on fares.md ?'
      }
    ]
  })
  const open = present(page)
  expect(open.drawn.slice(3)).toEqual([
    { row: 'n1:item-map' },
    { row: 'q-fares:item-fares' },
    { row: 'n2:item-times' }
  ])
})

it('keeps a note that asks about two items whole while one is open', () => {
  const page = chat(
    beside(note('q', [asks(FARES, 4, 'Which fares?'), asks(MAP, 5, 'Which piers?')]))
  )
  const rows = [{ row: 'q:item-fares' }, { row: 'q:item-map' }]
  expect(present(page, { answered: [FARES.uid] }).drawn.slice(3)).toEqual(rows)
  const both = present(page, { answered: [FARES.uid, MAP.uid] })
  expect(both.rows.at(-1)).toMatchObject({
    type: 'answered',
    sourceIds: ['q:item-fares', 'q:item-map'],
    asks: [{ uid: FARES.uid }, { uid: MAP.uid }]
  })
})

it.each([
  ['last', [asks(MAP, 4, 'Which piers?'), asks(FARES, 5, 'Which fares?')]],
  ['first', [asks(FARES, 5, 'Which fares?'), asks(MAP, 4, 'Which piers?')]]
])('tells only what was answered of a note whose %s ask was asked again', (_which, asked) => {
  const page = chat(beside(note('q1', asked), note('q2', [asks(FARES, 9, 'Which fares, then?')])))
  const given = present(page, { answered: [MAP.uid] })
  expect(given.rows.slice(3)).toMatchObject([
    { type: 'answered', sourceIds: ['q1:item-map'], asks: [{ uid: MAP.uid, questionId: 'e4' }] },
    { type: 'row', ref: 'q2:item-fares' }
  ])
  expect(given.omitted).toEqual(['q1:item-fares'])
  // Nor does the replaced one draw beside one that is still open.
  const open = present(page)
  expect(open.drawn.slice(3)).toEqual([{ row: 'q1:item-map' }, { row: 'q2:item-fares' }])
  expect(open.omitted).toEqual(['q1:item-fares'])
})

it('knows an ask it was handed over from by the item that asks it again', () => {
  const other = { botId: 'bot-other', name: 'Other' }
  const origin = { uid: 'item-origin', number: 21, title: 'Pier signs' }
  const handoffs: BotDecisionHandoff[] = [
    {
      kind: 'handoff',
      mirror: { botId: BOT, uid: MAP.uid },
      origin: { ...origin, botId: other.botId },
      question: { eventId: 'e4' }
    }
  ]
  const twice = note('q1', [asks(MAP, 4, 'Which signs?'), asks(FARES, 5, 'Which fares?')])
  const again = note('q2', [asks(origin, 9, 'Which signs, then?')], 'bot', other)
  const { rows, omitted } = present(chat(beside(twice, again)), {
    handoffs,
    answered: [FARES.uid]
  })
  expect(rows.slice(3)).toMatchObject([
    { type: 'answered', sourceIds: ['q1:item-fares'], asks: [{ uid: FARES.uid }] },
    { type: 'row', ref: 'q2:item-origin' }
  ])
  expect(omitted).toEqual(['q1:item-map'])
  // Asked once, it is the other bot's item that was answered, under the row this chat has of it.
  const once = present(chat(beside(twice)), { handoffs, answered: [FARES.uid, origin.uid] })
  expect(once.rows.at(-1)).toMatchObject({
    sourceIds: ['q1:item-map', 'q1:item-fares'],
    asks: [{ uid: origin.uid, ownerBotId: other.botId, number: 21 }, { uid: FARES.uid }]
  })
})

it("keeps an item's own open ask beside the one it carries for another item", () => {
  const origin = { botId: 'bot-other', uid: 'item-origin', number: 21, title: 'Pier signs' }
  const handoffs: BotDecisionHandoff[] = [
    {
      kind: 'handoff',
      mirror: { botId: BOT, uid: MAP.uid },
      origin,
      question: { eventId: 'e9' }
    }
  ]
  const own = note('q1', [asks(MAP, 4, 'Which piers?')])
  const carried = note('q2', [asks(MAP, 9, 'Which signs?')])
  const page = chat(beside(own, carried))
  const open = present(page, { handoffs })
  expect(open.drawn.slice(3)).toEqual([{ row: 'q1:item-map' }, { row: 'q2:item-map' }])
  expect(open.omitted).toEqual([])
  // Either can be answered without the other.
  expect(present(page, { handoffs, answered: [origin.uid] }).rows.slice(3)).toMatchObject([
    { type: 'row', ref: 'q1:item-map' },
    { type: 'answered', sourceIds: ['q2:item-map'], asks: [{ uid: origin.uid, questionId: 'e9' }] }
  ])
  expect(present(page, { handoffs, answered: [MAP.uid] }).rows.slice(3)).toMatchObject([
    { type: 'answered', sourceIds: ['q1:item-map'], asks: [{ uid: MAP.uid, questionId: 'e4' }] },
    { type: 'row', ref: 'q2:item-map' }
  ])
  // The other way round, and with each asked again by the item that asks it.
  const again = chat(beside(carried, note('q3', [asks(MAP, 12, 'Which piers, then?')]), own))
  const told = present(again, { handoffs })
  expect(told.drawn.slice(3)).toEqual([{ row: 'q2:item-map' }, { row: 'q3:item-map' }])
  expect(told.omitted).toEqual(['q1:item-map'])
})

it.each([
  ['the older', ['e4']],
  ['the newer', ['e9']],
  ['neither', ['e4', 'e9']]
])("replaces no ask while it can't be told which item asks %s", (_which, unplaced) => {
  const page = chat(
    beside(
      note('q1', [asks(FARES, 4, 'Which fares?')]),
      note('q2', [asks(FARES, 9, 'Which fares, then?')])
    )
  )
  const rows = [{ row: 'q1:item-fares' }, { row: 'q2:item-fares' }]
  expect(present(page, { unplaced }).drawn.slice(3)).toEqual(rows)
  expect(present(page).drawn.slice(3)).toEqual(rows.slice(1))
})

it("keeps a row that asks about its item twice, as which of them it shows can't be told", () => {
  const page = chat(
    beside(note('q', [asks(FARES, 4, 'Which fares?'), asks(FARES, 5, 'From which day?')]))
  )
  expect(present(page, { answered: [FARES.uid] }).rows.at(-1)).toMatchObject({
    type: 'row',
    ref: 'q:item-fares'
  })
})

it('keeps the newest ask of an item, and leaves bookkeeping to its page', () => {
  const { drawn, omitted } = present(
    chat(
      beside(
        note('q1', [asks(FARES, 4, 'Which fares?')]),
        note('n1', [move(MAP, 'working')]),
        note('c1', [commented(TIMES, 'Checked the winter list.')]),
        note('n2', [move(TIMES, 'working')]),
        note('q2', [asks(FARES, 9, 'Which fares, then?')])
      )
    )
  )
  expect(drawn.slice(3)).toEqual([
    { fold: ['n1:item-map', 'n2:item-times'] },
    { row: 'q2:item-fares' }
  ])
  expect(omitted).toEqual(['q1:item-fares', 'c1:item-times'])
})

it('keeps a move to Needs you in sight, whoever made it', () => {
  const { drawn } = present(
    chat(
      beside(
        note('n1', [move(MAP, 'working')]),
        note('n2', [move(MAP, 'needs_you')]),
        note('n3', [{ ...commented(TIMES, 'Later.'), status: 'needs_you' }], 'owner'),
        note('n4', [move(TIMES, 'working')])
      )
    )
  )
  expect(drawn.slice(3)).toEqual(
    ['n1:item-map', 'n2:item-map', 'n3:item-times', 'n4:item-times'].map((row) => ({ row }))
  )
})

it('leaves a failed worker, a failed run and a request in sight', () => {
  const { drawn, rows } = present(
    chat(
      beside(note('n1', [move(MAP, 'working')])),
      turn('t-a', [mail('mail-a', 'Atlas', 'The ink ran out'), quiet('q-a')]),
      beside(note('n2', [move(TIMES, 'working')]), notRun('not-run')),
      turn('t-b', [
        mail('mail-p', 'Birch', 'Please wait for me', { person: { accountId: 'someone' } }),
        quiet('q-b')
      ])
    ),
    { workers: [worker('Atlas', { state: 'failed', settledAt: 9_000 })] }
  )
  // A person's words, whoever carried them, keep the turn they opened too.
  expect(drawn.slice(3)).toEqual(
    ['n1:item-map', 'mail-a', 'n2:item-times', 'not-run', 'mail-p', 't-b'].map((row) => ({ row }))
  )
  expect(rows.slice(4, 8)).toMatchObject([
    { inline: { kind: 'update_group', updates: [{ id: 'mail-a', outcome: 'failure' }] } },
    { type: 'update' },
    {
      inline: {
        updates: [{ event: 'automation_not_started', name: 'Tide check', outcome: 'failure' }]
      }
    },
    { inline: { updates: [{ text: 'Please wait for me' }] } }
  ])
  expect(JSON.stringify(rows)).not.toContain('/Users/')
})

it('says what every other update is, and nothing of what it holds', () => {
  const remembered = {
    kind: 'status' as const,
    presentation: 'bot-memory-updated',
    text: 'Memory updated: the pier code is 4821',
    botMemoryUpdated: {
      botId: BOT,
      added: ['The pier code is 4821'],
      removed: [],
      topics: [],
      otherChanges: 0
    }
  }
  const memory = beside({ id: 'memory', body: remembered })
  const { drawn, rows } = present(
    chat(
      turn('t-run', [runs('run'), step('s-run'), quiet('q-run')]),
      beside(saved('saved'), toolAdded('tool')),
      memory
    )
  )
  expect(drawn.slice(3)).toEqual([{ fold: ['run', 'saved', 'tool', 'memory'] }])
  expect(rows.slice(3).map((row) => row.type === 'update' && row.update)).toMatchObject([
    { event: 'automation_ran', name: 'Tide check', text: 'Ran' },
    { event: 'automation_created', name: 'Tide check' },
    { event: 'tool_added', name: 'Charts' },
    { event: 'memory_updated', text: 'Memory updated' }
  ])
  expect(JSON.stringify(rows)).not.toMatch(/4821|charts\.invalid|tide tables/i)
})

it.each<[string, Parameters<typeof turn>, string[]]>([
  ['words', ['t', [mail('m', 'Atlas', 'Hi'), says('r', 'assistant', 'Noted.')]], ['t', 'r']],
  ['an edited file', ['t', [mail('m', 'Atlas', 'Hi'), edits('e'), quiet('q')]], ['t']],
  [
    "an edit of a subagent's",
    ['t', [mail('m', 'Atlas', 'Hi'), { ...edits('e'), agentId: 'helper' }, quiet('q')]],
    ['t']
  ],
  [
    'a pull request',
    [
      't',
      [mail('m', 'Atlas', 'Hi'), step('p', { name: 'Bash', input: { command: 'gh pr create' } })]
    ],
    ['t']
  ],
  ['a failed step', ['t', [mail('m', 'Atlas', 'Hi'), step('f', { state: 'failed' })]], ['t']],
  ['a failure', ['t', [mail('m', 'Atlas', 'Hi'), step('s')], { outcome: 'failure' }], ['t']],
  [
    'an end nobody saw',
    ['t', [mail('m', 'Atlas', 'Hi'), step('s')], { state: 'unverifiable', completedAt: undefined }],
    ['t']
  ],
  ['a person asking', ['t', [says('m', 'user', 'Anything new?'), quiet('q')]], ['t']],
  [
    'an open ask',
    ['t', [mail('m', 'Atlas', 'Hi'), note('n', [asks(FARES, 4, 'Which fares?')])]],
    ['t', 'n:item-fares']
  ]
])('keeps the work of a turn that left %s', (_what, given, rows) => {
  expect(present(chat(turn(...given))).drawn.slice(3)).toEqual(
    ['m', ...rows].map((row) => ({ row }))
  )
})

it('takes back the work of a turn that left nothing, and keeps what it wrote on items', () => {
  const page = chat(
    turn('t1', [
      mail('m1', 'Atlas', 'Drawn'),
      step('s1'),
      note('n1', [move(MAP, 'done')]),
      quiet('q1')
    ]),
    turn('t2', [mail('m2', 'Birch', 'Listed'), step('s2')])
  )
  const { drawn, messages } = present(page)
  expect(drawn.slice(3)).toEqual([{ fold: ['m1', 'n1:item-map', 'm2'] }])
  expect(messages.some(({ id }) => id === 't1' || id === 't2')).toBe(false)
})

it('takes back the work of a run that left nothing, though it was told what to do', () => {
  const { rows, omitted, messages } = present(chat(turn('t1', [runs('r1'), step('s1')])))
  expect(messages.map(({ id }) => id)).toContain('t1')
  expect(rows.map(({ id }) => id)).not.toContain('t1')
  expect(omitted).toContain('t1')
})

it('keeps the work of a prompt tried twice, as only the last try is known to have gone well', () => {
  const opener = mail('m1', 'Atlas', 'Drawn')
  const again = turn('t2', [opener, step('s2'), quiet('q2')]).slice(1)
  const tried = turn('t1', [opener, step('s1')], { outcome: 'failure' })
  expect(present(chat(tried, again)).drawn.slice(3)).toContainEqual({ row: 't1' })
})

it("keeps the work of a turn it can't see whole", () => {
  const whole = turn('t1', [mail('m1', 'Atlas', 'Drawn'), step('s1'), quiet('q1')])
  // The page starts below what opened it: a person may have.
  expect(present(journal(1, whole.slice(1))).drawn).toEqual([{ row: 't1' }])
  // The page ends in it: a file it edited may be further down. The turns above it have ended.
  const page = chat(whole, turn('t2', [mail('m2', 'Birch', 'Listed'), step('s2')]))
  expect(present(page).drawn.slice(3)).toEqual([{ fold: ['m1', 'm2'] }])
  expect(present(page, { hasNewer: true }).drawn.slice(3)).toEqual([
    { fold: ['m1', 'm2'] },
    { row: 't2' }
  ])
  // Its record is above the page, and the host says how it went.
  const latestTurn: AgentSessionLatestTurn = {
    itemId: 't1',
    observedAt: 1,
    turn: {
      turnId: 't1',
      state: 'completed',
      outcome: 'failure',
      startedAt: 1_000,
      completedAt: 2_000
    }
  }
  const failed = present(journal(1, whole.slice(2)), { latestTurn })
  expect(failed.drawn).toEqual([{ row: 't1' }])
  expect(failed.rows[0]).toMatchObject({ inline: { kind: 'work', text: 'Failed after 1s' } })
})

it.each<[string, Parameters<typeof step>[1], boolean]>([
  ['its output', { output: { ...CUT, head: 'pier 1' } }, true],
  ['its input and its output', { input: { command: 'cd docs' }, output: CUT }, true],
  [
    'its input, by the host that kept it',
    { input: { ...CUT, head: '{"command":"cd \u6e2f\u53e3' } },
    false
  ],
  ['a part of its input', { input: { edits: [{ ...CUT, head: '\u6e2f' }] } }, false],
  ['its output, by the host that kept it', { output: CUT }, false],
  ['something', { input: {} }, true]
])('keeps the work of a turn with a step that had %s cut', (_what, over, shortened) => {
  const page = (cut: boolean) =>
    chat(turn('t1', [mail('m1', 'Atlas', 'Drawn'), step('s1', cut ? over : {})])).map((item) =>
      item.itemId === 's1' && cut && shortened ? { ...item, shortened: true as const } : item
    )
  expect(present(page(false)).drawn.slice(3)).toEqual([{ row: 'm1' }])
  expect(present(page(true)).drawn.slice(3)).toEqual([{ row: 'm1' }, { row: 't1' }])
  // Nor by an older host, which doesn't say whose turn an entry is of.
  expect(present(unscoped(page(false))).drawn.slice(3)).toEqual([{ row: 'm1' }])
  expect(present(unscoped(page(true))).drawn.slice(3)).toEqual([{ row: 'm1' }, { row: 't1' }])
})

it("keeps only the work of the turn that was cut, unless that can't be told", () => {
  const cut = step('s2', { output: CUT })
  const turns = [
    turn('t1', [mail('m1', 'Atlas', 'Drawn'), step('s1')]),
    turn('t2', [mail('m2', 'Birch', 'Listed'), cut]),
    turn('t3', [mail('m3', 'Atlas', 'Printed'), step('s3')])
  ]
  const work = (items: AgentJournalRenderItem[]) =>
    present(items).rows.flatMap(({ id }) => (id.startsWith('t') ? [id] : []))
  expect(work(chat(...turns))).toEqual(['t-ask', 't2'])
  expect(work(unscoped(chat(...turns)))).toEqual(['t-ask', 't2'])
  // Above the first turn an older host kept, it may be of any.
  const above = beside(step('s0', { output: CUT }))
  const [first, , third] = turns
  expect(work(journal(1, above, chat(first!, third!)))).toEqual(['t-ask'])
  expect(work(unscoped(journal(1, above, chat(first!, third!))))).toEqual(['t-ask', 't1', 't3'])
})

it('keeps an ask that was cut a card, though its question is still named and answered', () => {
  const items = chat(beside(note('q', [asks(FARES, 4, 'Which fares?')])))
  const cut = items.map((item) =>
    item.itemId === 'q' ? { ...item, shortened: true as const } : item
  )
  expect(present(items, { answered: [FARES.uid] }).rows.at(-1)!.type).toBe('answered')
  expect(present(cut, { answered: [FARES.uid] }).rows.at(-1)).toEqual({
    id: 'q:item-fares',
    type: 'row',
    sourceIds: ['q:item-fares'],
    ref: 'q:item-fares'
  })
})

it('keeps the progress a work row tells with that row', () => {
  const { rows } = present(
    chat(
      turn('t1', [
        mail('m1', 'Atlas', 'Drawn'),
        says('p1', 'assistant', 'Looking.'),
        step('s1'),
        says('r1', 'assistant', 'All good.')
      ])
    )
  )
  expect(rows.slice(4)).toEqual([
    { id: 't1', type: 'row', sourceIds: ['t1', 'p1'], ref: 't1' },
    { id: 'r1', type: 'row', sourceIds: ['r1'], ref: 'r1' }
  ])
})

it('tells every reply of a turn two pages share once, in its order', () => {
  const record = turn('t1', [
    says('ask', 'user', 'Check every pier.'),
    says('p1', 'assistant', 'The west side first.'),
    step('s1'),
    says('p2', 'assistant', 'Now the east side.'),
    step('s2'),
    says('p3', 'assistant', 'One pier is closed.'),
    says('r', 'assistant', 'All piers are checked.')
  ])
  const all = journal(1, record)
  const { itemId, observedAt, body } = all[1]!
  if (body.kind !== 'turn') {
    throw new Error("The second entry is the turn's record.")
  }
  const newer = present(all.slice(5), { latestTurn: { itemId, observedAt, turn: body } })
  const older = present(all.slice(0, 5), { hasNewer: true })
  // A phone keeps the newer page's row where both have one.
  const later = new Set(newer.messages.map(({ id }) => id))
  const joined = [...older.messages.filter(({ id }) => !later.has(id)), ...newer.messages]
  expect(joined.flatMap(({ kind, id }) => (kind === 'bot_reply' ? [id] : []))).toEqual([
    'p1',
    'p2',
    'p3',
    'r'
  ])
  expect(joined.filter(({ id }) => id === 't1')).toHaveLength(1)
  for (const said of ['The west side first.', 'Now the east side.', 'One pier is closed.']) {
    expect(JSON.stringify(joined).split(said)).toHaveLength(2)
  }
  const sources = [older, newer].map(({ rows }) => rows.flatMap(({ sourceIds }) => sourceIds))
  expect(sources).toEqual([
    ['ask', 't1', 'p1', 'p2'],
    ['t1', 'p3', 'r']
  ])
})

it("keeps the mail of a worker whose end can't be told in sight", () => {
  const page = chat(
    beside(note('n1', [move(MAP, 'working')])),
    turn('t1', [mail('m1', 'Atlas', 'The map is with the printer'), quiet('q1')]),
    turn('t2', [mail('m2', 'Atlas', 'I am done'), quiet('q2')])
  )
  const drawn = (...workers: OrchestrationSessionWorker[]) =>
    present(page, { workers }).drawn.slice(3)
  expect(drawn(worker('Atlas'))).toEqual([{ fold: ['n1:item-map', 'm1', 'm2'] }])
  expect(drawn(worker('Birch'))).toEqual(['n1:item-map', 'm1', 'm2'].map((row) => ({ row })))
  // Only the last row about it tells how it ended.
  expect(drawn(worker('Atlas', { state: 'unverifiable' }))).toEqual([
    { fold: ['n1:item-map', 'm1'] },
    { row: 'm2' }
  ])
  // Mail of another chat's is no worker's.
  const peer = chat(
    beside(note('n1', [move(MAP, 'working')])),
    turn('t1', [mail('m1', 'Cedar', 'Hello', { relation: 'none' }), quiet('q1')])
  )
  expect(present(peer).drawn.slice(3)).toEqual([{ fold: ['n1:item-map', 'm1'] }])
})

it.each<[string, OrchestrationSessionWorker[]]>([
  ['failed', [worker('Birch', { state: 'failed', settledAt: 1 })]],
  ["can't be told of", [worker('Birch', { state: 'unverifiable' })]],
  ["isn't known", []]
])('keeps mail of two workers in sight when one of them %s', (_what, birch) => {
  const atlas = worker('Atlas', { state: 'completed', settledAt: 1, summary: 'Six piers drawn' })
  // Only the start of the one that went well is on the page.
  const page = chat(
    beside(started('start-atlas', 'Atlas', 'Draw the map'), linked('link-atlas', 'Atlas', MAP)),
    turn('t1', [batch('both', 'Two reports', 'Atlas', 'Birch'), quiet('q1')]),
    beside(note('n1', [move(TIMES, 'working')]))
  )
  const { rows, drawn } = present(page, { workers: [atlas, ...birch] })
  expect(drawn.slice(3)).toEqual([
    { row: 'start-atlas' },
    { row: 'both' },
    { row: 'n1:item-times' }
  ])
  const row = JSON.stringify(rows.find(({ id }) => id === 'both'))
  expect(row).not.toMatch(/Six piers drawn|success|item-map/)
})

it('keeps mail in sight that a Dispatch nobody can tell of sent, alone or with one that went well', () => {
  const atlas = worker('Atlas', { state: 'completed', settledAt: 1, summary: 'Six piers drawn' })
  const birch = {
    address: 'dispatch:dispatch_Birch',
    terminalHandle: null,
    knotportSessionId: null
  }
  // It ran in the chat the one that went well did.
  const shared = { ...birch, knotportSessionId: testKnotportSessionId('session_Atlas') }
  // As a host sends it that doesn't say what the last sender is to the chat.
  const unsaid = (entry: Entry, party: Partial<AgentMessageSender['party']> = {}): Entry => {
    if (entry.body.kind !== 'message' || !entry.body.from) {
      throw new Error('Mail is a message.')
    }
    const { from } = entry.body
    const senders = from.senders.map((sender, index) =>
      index === from.senders.length - 1
        ? { ...sender, party: { ...sender.party, ...party }, relation: undefined }
        : sender
    )
    return { ...entry, body: { ...entry.body, from: { ...from, senders } } }
  }
  const drawnWith = (sent: Entry, workers = [atlas]) => {
    const page = chat(
      beside(started('start-atlas', 'Atlas', 'Draw the map'), linked('link-atlas', 'Atlas', MAP)),
      turn('t1', [sent, quiet('q1')]),
      beside(note('n1', [move(TIMES, 'working')]))
    )
    const { rows, drawn } = present(page, { workers })
    return { drawn: drawn.slice(3), row: rows.find(({ id }) => id === sent.id) }
  }
  const apart = (id: string) => [{ row: 'start-atlas' }, { row: id }, { row: 'n1:item-times' }]
  const both = batch('both', 'Two reports', 'Atlas', 'Birch')
  const alone = mail('m1', 'Birch', 'Hi')
  for (const [sent, workers] of [
    [unsaid(both, birch)],
    [unsaid(both, shared)],
    [unsaid(both)],
    [unsaid(alone, birch)],
    [unsaid(alone, shared)],
    // Nor is it told by the start on the page when no worker could be read.
    [unsaid(alone, shared), []]
  ] satisfies [Entry, OrchestrationSessionWorker[]?][]) {
    const { drawn, row } = drawnWith(sent, workers)
    expect(drawn).toEqual(apart(sent.id))
    expect(row).toMatchObject({ type: 'row' })
    expect(JSON.stringify(row)).not.toMatch(/Six piers drawn|success|item-map/)
  }
  // Another chat that wrote by itself was looked up, and is none of its workers.
  expect(drawnWith(unsaid(alone)).drawn).toEqual([{ fold: ['start-atlas', 'm1', 'n1:item-times'] }])
})

it('says the end of none of the workers when mail is of several that went well', () => {
  const ended = (name: string) =>
    worker(name, { state: 'completed', settledAt: 1, summary: `${name} is done` })
  const page = chat(
    beside(started('start-atlas', 'Atlas', 'Draw the map'), linked('link-atlas', 'Atlas', MAP)),
    turn('t1', [mail('m1', 'Atlas', 'Drawn'), quiet('q1')]),
    turn('t2', [batch('both', 'Two reports', 'Atlas', 'Birch'), quiet('q2')])
  )
  const { rows, drawn } = present(page, { workers: [ended('Atlas'), ended('Birch')] })
  expect(drawn.slice(3)).toEqual([{ fold: ['start-atlas', 'm1', 'both'] }])
  const told = (id: string) => JSON.stringify(rows.find((row) => row.id === id))
  expect(told('m1')).toContain('Atlas is done')
  expect(told('both')).not.toMatch(/is done|success|item-map/)
})

it('is not sent when it is too long to send whole', () => {
  const notes = (count: number, said: string) =>
    beside(
      ...Array.from({ length: count }, (_, index) => note(`n${index}`, [move(MAP, 'done', said)]))
    )
  const read = (items: AgentJournalRenderItem[]) =>
    gatewayPresentation({
      items,
      cards: gatewayPageCards(items),
      visible: readVisibleThread(items),
      asks: new Map(),
      silentTurns: new Set(),
      ...gatewayWorkerRows([], [], { overflow: new Set(), allRead: true })
    })
  expect(read(journal(1, notes(400, '')))?.rows).toHaveLength(400)
  expect(read(journal(1, notes(401, '')))).toBeUndefined()
  const long = Array.from({ length: 80 }, (_, index) => says(`m${index}`, 'user', 'x'))
  expect(read(journal(1, beside(...long)))?.rows).toHaveLength(80)
  const wide = note(
    'wide',
    Array.from({ length: 3_000 }, (_, index) => ({
      ...move(MAP, 'done'),
      uid: `item-${index}`,
      title: 'A title of a usual length, for one of many items'
    }))
  )
  expect(read(journal(1, beside(wide)))).toBeUndefined()
})
