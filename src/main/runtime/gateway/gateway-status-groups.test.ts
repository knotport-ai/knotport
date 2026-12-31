import { expect, it } from 'vitest'
import { testKnotportSessionId } from '../../../shared/agent-session/identity/knotport-session-address-test-fixture'
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import type { AgentMessageSender } from '../../../shared/agent-session/journal/agent-session-message-source'
import type { BotItemNoteBy, BotItemNoteEntry } from '../../../shared/bots/bot-item-note'
import { botContextNoteBody } from '../../../shared/bots/bot-context-note'
import { botRequestCardBody } from '../../../shared/bots/bot-request-card'
import type { OrchestrationSessionWorker } from '../../../shared/orchestration-session-workers'
import { CHIEF_CARDS, planEntry, rollupEntry } from './gateway-goal-cards.test-fixture'
import { withGatewayStatusGroups } from './gateway-status-groups'
import { visibleThreadRows, type GatewayThreadMessage } from './gateway-visible-thread'

const EXPORT = { uid: 'item-export', number: 7, title: 'Export the audit log' }
const COPY = { uid: 'item-copy', number: 8, title: 'Proofread the release notes' }

const entry = (
  itemId: string,
  observedAt: number,
  body: AgentJournalRenderItem['body']
): AgentJournalRenderItem => ({ itemId, observedAt, sequence: observedAt, revision: 1, body })

const note = (
  id: string,
  at: number,
  entries: BotItemNoteEntry[],
  by: BotItemNoteBy = 'bot'
): AgentJournalRenderItem => entry(id, at, { kind: 'bot-item-note', noteId: id, by, entries })

const sender = (name: string): AgentMessageSender => ({
  party: {
    address: `chat_${name}`,
    terminalHandle: null,
    knotportSessionId: testKnotportSessionId(`session_${name}`)
  },
  name,
  agent: 'codex',
  relation: 'worker'
})

const started = (id: string, at: number, name: string): AgentJournalRenderItem =>
  entry(id, at, {
    kind: 'agent-start',
    dispatchId: `dispatch_${name}`,
    task: `Work of ${name}`,
    worker: sender(name)
  })

const linked = (id: string, at: number, name: string, item: typeof EXPORT) =>
  note(id, at, [
    { ...item, status: 'working', event: 'linked', refs: [`dispatch:dispatch_${name}`] }
  ])

const says = (
  id: string,
  at: number,
  role: 'user' | 'assistant',
  text: string,
  name?: string
): AgentJournalRenderItem =>
  entry(id, at, {
    kind: 'message',
    role,
    blocks: [{ type: 'text', text }],
    ...(name ? { from: { kind: 'agent', senders: [sender(name)], orchestration: null } } : {})
  })

const worker = (
  name: string,
  extra: Partial<OrchestrationSessionWorker> = {}
): OrchestrationSessionWorker => ({
  dispatchId: `dispatch_${name}`,
  taskId: `task_${name}`,
  runId: 'run',
  title: name,
  agent: 'codex',
  state: 'working',
  liveness: 'live',
  host: 'local',
  worktreeId: null,
  address: `chat_${name}`,
  paneKey: null,
  chatSessionId: `session_${name}`,
  startedAt: 0,
  settledAt: null,
  ...extra
})

const grouped = (
  items: AgentJournalRenderItem[],
  workers: OrchestrationSessionWorker[] = []
): GatewayThreadMessage[] => withGatewayStatusGroups(visibleThreadRows(items), items, workers)

/** Each row a phone that knows groups draws: a group as `title: actions`, else its id. */
const drawn = (rows: GatewayThreadMessage[]): string[] =>
  rows
    .filter((row) => !row.grouped)
    .map((row) =>
      row.updates
        ? `${row.itemTitle ?? '-'}: ${row.updates.map((update) => update.id.split(':')[0]).join(',')}`
        : row.id
    )

const move = (
  item: typeof EXPORT,
  to: 'working' | 'done' | 'needs_you',
  text?: string
): BotItemNoteEntry => ({
  ...item,
  status: to,
  event: 'status',
  from: 'planned',
  to,
  ...(text ? { note: text } : {})
})

it('puts the updates of parallel workers under the item each is about, with its title once', () => {
  const rows = grouped(
    [
      says('ask', 1, 'user', 'Ship both.'),
      note('made', 2, [{ ...EXPORT, status: 'planned', event: 'made' }]),
      started('start-a', 3, 'Atlas'),
      linked('link-a', 4, 'Atlas', EXPORT),
      started('start-b', 5, 'Birch'),
      linked('link-b', 6, 'Birch', COPY),
      says('mail-a', 7, 'user', 'Export the audit log: CSV works', 'Atlas'),
      says('mail-b', 8, 'user', 'Two typos fixed', 'Birch'),
      note('done-a', 9, [move(EXPORT, 'done', 'Merged after review')])
    ],
    [
      worker('Atlas', { state: 'completed', settledAt: 327_000, summary: 'CSV and JSON export' }),
      worker('Birch')
    ]
  )
  expect(drawn(rows)).toEqual([
    'ask',
    `${EXPORT.title}: made,start-a,mail-a,done-a`,
    `${COPY.title}: start-b,mail-b`
  ])
  const group = rows.find((row) => row.kind === 'update_group')
  expect(group).toMatchObject({
    id: `updates:made:${EXPORT.uid}`,
    role: 'assistant',
    fold: 'item',
    at: 2,
    text: 'Export the audit log · Done · 4 updates',
    itemUID: EXPORT.uid,
    itemNumber: 7,
    itemStatus: 'done',
    workerSummary: 'CSV and JSON export',
    outcome: 'success',
    durationMs: 327_000,
    durationText: 'Worked for 5m 27s'
  })
  expect(group?.updates).toMatchObject([
    { action: 'status', status: 'planned', created: true, text: '' },
    { action: 'started', agent: 'codex', name: 'Atlas', conversationId: 'session_Atlas' },
    {
      action: 'reported',
      text: 'CSV works',
      outcome: 'success',
      durationText: 'Worked for 5m 27s'
    },
    { action: 'status', status: 'done', text: 'Merged after review' }
  ])
  // An item change goes by the id of the flat row that tells it too.
  expect(rows.some((row) => row.grouped && row.id === group?.updates?.[0]?.id)).toBe(true)
  expect(group?.updates?.some((update) => update.text.includes(EXPORT.title))).toBe(false)
})

it('leaves every row an older phone draws in place and in order', () => {
  const items = [
    says('ask', 1, 'user', 'Ship it.'),
    note('working', 2, [move(EXPORT, 'working')]),
    says('reply', 3, 'assistant', 'On it.'),
    note('done', 4, [move(EXPORT, 'done')])
  ]
  const before = visibleThreadRows(items)
  const after = grouped(items).filter((row) => row.kind !== 'update_group')
  expect(after.map(({ grouped: _grouped, ...row }) => row)).toEqual(before)
  expect(after.map((row) => row.grouped)).toEqual([undefined, true, undefined, true])
})

it('never puts a Needs you change in a group, and ends the groups there', () => {
  const rows = grouped([
    note('working', 1, [move(EXPORT, 'working')]),
    note('asks', 2, [
      {
        ...EXPORT,
        status: 'needs_you',
        event: 'commented',
        text: 'CSV or JSON?',
        question: { id: 'q1', text: 'CSV or JSON?' }
      }
    ]),
    note('bare', 3, [move(COPY, 'needs_you')]),
    note('done', 4, [move(EXPORT, 'done')])
  ])
  expect(drawn(rows)).toEqual([
    `${EXPORT.title}: working`,
    `asks:${EXPORT.uid}`,
    `bare:${COPY.uid}`,
    `${EXPORT.title}: done`
  ])
  expect(rows.filter((row) => row.itemStatus === 'needs_you' && row.grouped)).toEqual([])
})

it("keeps a failed worker's last update alone, with how long it ran", () => {
  const rows = grouped(
    [
      started('start', 1, 'Atlas'),
      linked('link', 2, 'Atlas', EXPORT),
      says('mail', 3, 'user', 'Reading the schema', 'Atlas'),
      says('failed', 4, 'user', 'The build broke', 'Atlas'),
      note('next', 5, [move(EXPORT, 'working')])
    ],
    [worker('Atlas', { state: 'failed', settledAt: 12_000 })]
  )
  expect(drawn(rows)).toEqual([
    `${EXPORT.title}: start,mail`,
    `${EXPORT.title}: failed`,
    `${EXPORT.title}: next`
  ])
  expect(rows.find((row) => row.id === 'updates:failed')).toMatchObject({
    outcome: 'failure',
    durationText: 'Failed after 12s',
    updates: [{ action: 'reported', text: 'The build broke', outcome: 'failure' }]
  })
})

it('hides the quiet bookkeeping of an item without a group for it', () => {
  const rows = grouped([
    note('owner', 1, [move(EXPORT, 'done')], 'owner'),
    note('comment', 2, [{ ...COPY, status: 'working', event: 'commented', text: 'Read it' }])
  ])
  expect(rows).toHaveLength(2)
  expect(drawn(rows)).toEqual([])
})

it('tells one change to several items as one update that names them', () => {
  const rows = grouped([note('bulk', 1, [move(EXPORT, 'done'), move(COPY, 'done')])])
  const group = rows.find((row) => row.kind === 'update_group')
  expect(group).not.toHaveProperty('itemUID')
  expect(group?.updates).toMatchObject([
    {
      action: 'status',
      status: 'done',
      text: `${EXPORT.title}, ${COPY.title}`,
      items: [
        { uid: EXPORT.uid, status: 'done' },
        { uid: COPY.uid, status: 'done' }
      ]
    }
  ])
})

it('keeps a request to another bot on its own row, and item groups going past it', () => {
  const request = { toBotId: 'bot-pip', toBotName: 'Pip', subject: 'Check the copy' }
  const rows = grouped([
    note('working', 1, [move(EXPORT, 'working')]),
    entry('handed', 2, botRequestCardBody({ ...request, purpose: 'handoff', messageId: 'msg_1' })),
    note('done', 3, [move(EXPORT, 'done')]),
    entry(
      'refused',
      4,
      botRequestCardBody({ ...request, purpose: 'question', refusal: 'bot_paused' })
    )
  ])
  expect(drawn(rows)).toEqual([`${EXPORT.title}: working,done`, '-: handed', '-: refused'])
  expect(rows.flatMap((row) => row.updates ?? []).slice(2)).toMatchObject([
    { action: 'handoff', name: 'Pip', botId: 'bot-pip', text: 'Check the copy' },
    { action: 'not_sent', name: 'Pip', outcome: 'failure' }
  ])
})

it('ends the updates before a goal card, and starts them again after it', () => {
  const items = [
    note('made', 1, [{ ...EXPORT, status: 'planned', event: 'made' }]),
    note('begun', 2, [move(EXPORT, 'working')]),
    rollupEntry({}, 3),
    note('noted', 4, [move(EXPORT, 'working', 'CSV works')]),
    planEntry({}, 5),
    note('done', 6, [move(EXPORT, 'done')])
  ]
  const [rollup, plan] = [items[2]!.itemId, items[4]!.itemId]
  const rows = withGatewayStatusGroups(visibleThreadRows(items, null, CHIEF_CARDS), items, [])
  expect(drawn(rows)).toEqual([
    `${EXPORT.title}: made,begun`,
    rollup,
    `${EXPORT.title}: noted`,
    plan,
    `${EXPORT.title}: done`
  ])
  // Each card is one row of its own: in no group, and not marked as told by one.
  const cards = rows.filter(({ id }) => id === rollup || id === plan)
  expect(cards.map(({ kind, grouped: inGroup }) => [kind, inGroup])).toEqual([
    ['goal_rollup', undefined],
    ['goal_plan', undefined]
  ])
  expect(rows.flatMap(({ updates = [] }) => updates.map(({ id }) => id))).not.toContain(rollup)
  // A phone that is not sent them has its updates together, as before.
  expect(drawn(grouped(items))).toEqual([`${EXPORT.title}: made,begun,noted,done`])
})

it('puts a group where its first told update came, not at a note a phone has no words for', () => {
  const rows = grouped([
    says('ask', 1, 'user', 'Watch the build.'),
    entry('soul', 2, botContextNoteBody({ botId: 'bot-moss', changed: ['soul'] })),
    note('moved', 3, [move(EXPORT, 'working')]),
    says('mail', 4, 'user', 'The build is green.', 'Atlas')
  ])
  expect(drawn(rows)).toEqual(['ask', `${EXPORT.title}: moved`, '-: mail'])
})
