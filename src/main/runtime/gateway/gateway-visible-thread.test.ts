import { describe, expect, it } from 'vitest'
import type {
  AgentJournalRenderItem,
  AgentJournalTurnLifecycle
} from '../../../shared/agent-session/journal/agent-session-journal-types'
import { selectStructuredAgentSettledTurns } from '../../../shared/agent-session/view/structured-agent-session-turn-timing'
import { goalUrgentBody } from '../../../shared/bots/bot-goal-cards'
import {
  goalPlanBody,
  goalRollupBody,
  type GoalPlanCard,
  type GoalRollupRow
} from '../../../shared/bots/bot-goal-rollup-cards'
import {
  GATEWAY_GOAL_CARD_LIMIT,
  GATEWAY_THREAD_TEXT_LIMIT
} from '../../../shared/gateway/gateway-network-v1'
import { formatNativeChatTurnStatusLabel } from '../../../shared/native-chat/transcript/turns/native-chat-turn-status'
import { shortenedAgentJournalItem } from '../../native-chat/agent-session-wire/publication/history/agent-session-item-wire-form'
import {
  CHIEF,
  CHIEF_CARDS,
  goalCardsThread,
  hostEntry,
  planCard,
  planEntry,
  proposalRef,
  rollupCard,
  rollupEntry
} from './gateway-goal-cards.test-fixture'
import { visibleThreadRows } from './gateway-visible-thread'

it('checks provenance before projecting a user role or cutting its text', () => {
  const prompt = (text: string, source = {}) => ({
    itemId: 'message',
    observedAt: 10,
    body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text }], ...source }
  })
  expect(
    visibleThreadRows([
      prompt('Private', { from: { kind: 'agent' } }),
      prompt('Unknown', { from: { kind: 'new' } }),
      prompt('Task instructions', { agentStart: true }),
      prompt(`${'x'.repeat(50000)}[Payload: {}]`),
      prompt('Rejected worker_done: missing verdictPath'),
      prompt('NO_REPLY')
    ])
  ).toEqual([])
  expect(visibleThreadRows([prompt('Please review')])).toEqual([
    { id: 'message', at: 10, kind: 'human_comment', role: 'user', text: 'Please review' }
  ])
})

it('keeps the item UID across two notes sharing a display number', () => {
  const entries = ['one', 'two'].map((uid) => ({ uid, number: 98, status: 'needs_you' }))
  expect(
    visibleThreadRows([{ itemId: 'note', body: { kind: 'bot-item-note', entries } }]).map(
      (row) => row.itemUID
    )
  ).toEqual(['one', 'two'])
})

it('folds away internal agent-mail and NO_REPLY turns even when they ran tool calls, while retaining visible turns', () => {
  const attachment = [{ id: 'att-1', name: 'plot.png', bytes: 42 }]
  const rows = visibleThreadRows([
    {
      itemId: 'mail-1',
      observedAt: 10,
      body: {
        kind: 'message',
        role: 'user',
        from: { kind: 'agent' },
        blocks: [{ type: 'text', text: 'worker_done' }]
      }
    },
    {
      itemId: 'turn-internal',
      observedAt: 11,
      body: { kind: 'turn', state: 'completed', outcome: 'success', durationMs: 4000 }
    },
    {
      itemId: 'tool-internal',
      observedAt: 12,
      turnScope: { kind: 'turn', turnItemId: 'turn-internal' },
      body: { kind: 'tool-call' }
    },
    {
      itemId: 'reply-quiet',
      observedAt: 13,
      turnScope: { kind: 'turn', turnItemId: 'turn-internal' },
      body: {
        kind: 'message',
        role: 'assistant',
        mobileAttachments: attachment,
        blocks: [{ type: 'text', text: 'NO_REPLY' }]
      }
    },
    {
      itemId: 'owner-msg',
      observedAt: 20,
      body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text: 'Summarize status' }] }
    },
    {
      itemId: 'turn-visible',
      observedAt: 21,
      body: { kind: 'turn', state: 'completed', outcome: 'success', durationMs: 3000 }
    },
    {
      itemId: 'tool-visible',
      observedAt: 22,
      turnScope: { kind: 'turn', turnItemId: 'turn-visible' },
      body: { kind: 'tool-call' }
    },
    {
      itemId: 'reply-visible',
      observedAt: 23,
      turnScope: { kind: 'turn', turnItemId: 'turn-visible' },
      body: { kind: 'message', role: 'assistant', blocks: [{ type: 'text', text: 'All green.' }] }
    }
  ])
  expect(rows).toEqual([
    { id: 'owner-msg', at: 20, role: 'user', kind: 'human_comment', text: 'Summarize status' },
    {
      id: 'turn-visible',
      at: 21,
      role: 'assistant',
      kind: 'work',
      fold: 'work',
      text: 'Worked for 3s',
      detail: '1 tool call'
    },
    { id: 'reply-visible', at: 23, role: 'assistant', kind: 'bot_reply', text: 'All green.' }
  ])
})

it('keeps a reply that names internal mail and drops the mail itself', () => {
  const said = 'Worker finished and sent worker_done (status); tests pass.'
  const mail = [
    '\u2500\u2500\u2500\u2500 From: WORKER (structworker_1) (worker_done) \u2500\u2500\u2500\u2500',
    'Subject: Done',
    '[Payload: {"verdictPath":"/tmp/verdict"}]'
  ].join('\n')
  const message = (itemId: string, role: string, text: string, source = {}) => ({
    itemId,
    observedAt: 10,
    body: { kind: 'message', role, blocks: [{ type: 'text', text }], ...source }
  })
  expect(
    visibleThreadRows([
      message('user-mail', 'user', mail),
      message('user-rejected', 'user', 'Rejected worker_done: missing verdictPath'),
      message('assistant-mail', 'assistant', mail),
      message('assistant-sourced', 'assistant', said, { from: { kind: 'agent' } }),
      message('quiet', 'assistant', 'NO_REPLY'),
      message('reply', 'assistant', said),
      message('marked', 'assistant', `${said}\n\nNO_REPLY`)
    ]).map(({ id, kind, text }) => ({ id, kind, text }))
  ).toEqual([
    { id: 'reply', kind: 'bot_reply', text: said },
    { id: 'marked', kind: 'bot_reply', text: said }
  ])
})

type SettledTurn = Omit<AgentJournalTurnLifecycle, 'turnId'>

it.each<[string, SettledTurn, string]>([
  [
    'the host interval of a sent turn over the provider measurement',
    { state: 'completed', outcome: 'success', requestedAt: 500, durationMs: 174_000 },
    'Worked for 5m 27s'
  ],
  [
    'the provider measurement without a send time',
    { state: 'completed', outcome: 'success', durationMs: 174_000 },
    'Worked for 2m 54s'
  ],
  ['the host interval alone', { state: 'completed' }, 'Worked for 5m 27s'],
  ['a failure', { state: 'completed', outcome: 'failure' }, 'Failed after 5m 27s'],
  ['a Stop', { state: 'interrupted', outcome: 'cancellation' }, 'Interrupted after 5m 27s'],
  ['a replaced turn', { state: 'interrupted', outcome: 'superseded' }, 'Interrupted after 5m 27s'],
  ['a host that quit', { state: 'interrupted' }, 'Worked for 5m 27s']
])('words a settled turn like the desktop chat: %s', (_, settled, expected) => {
  const turn: AgentJournalTurnLifecycle = {
    turnId: 'provider',
    startedAt: 1000,
    completedAt: 328_000,
    ...settled
  }
  const body = { kind: 'turn' as const, ...turn }
  const row: AgentJournalRenderItem = {
    itemId: 'turn',
    observedAt: 1000,
    sequence: 1,
    revision: 1,
    turnScope: { kind: 'thread' },
    body
  }
  const rows = visibleThreadRows([
    row,
    {
      itemId: 'reply',
      observedAt: 1001,
      turnScope: { kind: 'turn', turnItemId: 'turn' },
      body: { kind: 'message', role: 'assistant', blocks: [{ type: 'text', text: 'Here.' }] }
    }
  ])
  expect(rows[0]).toMatchObject({ id: 'turn', kind: 'work', fold: 'work', text: expected })

  const [desktop] = selectStructuredAgentSettledTurns([row]).values()
  expect(desktop && formatNativeChatTurnStatusLabel({ ...desktop, elapsedSeconds: 0 })).toBe(
    expected
  )
})

it('shows a turn that failed before it said or did anything, unless mail opened it', () => {
  const failed = {
    itemId: 'turn',
    observedAt: 11,
    body: { kind: 'turn', state: 'completed', outcome: 'failure', startedAt: 1, completedAt: 5001 }
  }
  const prompt = (source = {}) => ({
    itemId: 'prompt',
    observedAt: 10,
    body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text: 'Go' }], ...source }
  })
  expect(visibleThreadRows([prompt(), failed]).map(({ text }) => text)).toEqual([
    'Go',
    'Failed after 5s'
  ])
  expect(visibleThreadRows([prompt({ from: { kind: 'agent' } }), failed])).toEqual([])
})

describe('the goal cards of a chat', () => {
  const cards = (...items: object[]) => visibleThreadRows(items, null, CHIEF_CARDS)

  const MAIL = '━━ from: a worker (status) ━━\nSubject: Private'
  const told = { at: 10, role: 'assistant', cut: true } as const
  const onTheComputer = {
    goal_rollup: {
      ...told,
      kind: 'goal_rollup',
      text: 'Open this briefing in Knotport on your computer.'
    },
    goal_plan: {
      ...told,
      kind: 'goal_plan',
      text: 'Open this plan in Knotport on your computer.'
    }
  } as const

  it('stand where the host wrote them, with only the fields a phone knows', () => {
    const rollup = rollupCard({
      summary: 'Two pages are out of date.',
      rows: [
        {
          ...proposalRef('p1'),
          assignee: { botId: 'bot-build', botName: 'Build' },
          also: [proposalRef('p2')]
        }
      ]
    })
    const plan = planCard({ snoozeUntil: 99 })
    const secret = { privateNote: 'SECRET' }
    const says = (id: string, role: string, text: string, source = {}) => ({
      itemId: id,
      observedAt: 1,
      body: { kind: 'message', role, blocks: [{ type: 'text', text }], ...source }
    })
    const items = [
      says('ask', 'user', 'What is new?'),
      hostEntry(
        'goal-rollup:r1',
        {
          ...goalRollupBody({
            ...rollup,
            ...secret,
            rows: rollup.rows.map((row) => ({ ...row, ...secret }))
          }),
          // What a phone is told is made from the card, never taken from the line.
          text: 'SECRET'
        },
        2
      ),
      says('mail', 'user', 'SECRET', { from: { kind: 'agent' }, orchestration: {} }),
      { itemId: 'tool', body: { kind: 'tool-call', name: 'SECRET' } },
      { itemId: 'line', body: { kind: 'status', text: 'SECRET' } },
      hostEntry('goal-plan:p1', { ...goalPlanBody({ ...plan, ...secret }), text: 'SECRET' }, 3),
      says('answer', 'assistant', 'Confirm it on the card.')
    ]
    const rows = cards(...items)
    expect(rows).toEqual([
      { id: 'ask', at: 1, role: 'user', kind: 'human_comment', text: 'What is new?' },
      {
        id: 'knotport:goal-rollup%3Ar1',
        at: 2,
        role: 'assistant',
        kind: 'goal_rollup',
        text: 'Morning briefing: 2 from 1 bot. Proposal p1 (Docs, for Build) + Proposal p2 (Docs)',
        goalRollup: rollup
      },
      {
        id: 'knotport:goal-plan%3Ap1',
        at: 3,
        role: 'assistant',
        kind: 'goal_plan',
        text: 'Waiting for you to confirm. Go ahead: Proposal p1 (Docs)',
        goalPlan: plan
      },
      { id: 'answer', at: 1, role: 'assistant', kind: 'bot_reply', text: 'Confirm it on the card.' }
    ])
    expect(JSON.stringify(rows)).not.toContain('SECRET')
  })

  it('are not there for a phone that did not ask, for which nothing else changes', () => {
    const { items } = goalCardsThread.history
    const without = items.filter(({ body }) => body.kind !== 'status')
    expect(without.length).toBeLessThan(items.length)
    expect(visibleThreadRows(items)).toEqual(visibleThreadRows(without))
  })

  const plan = goalPlanBody(planCard())
  it.each<[string, object]>([
    ['of another bot', planEntry({ botId: 'bot-docs' })],
    ['a briefing of another bot', rollupEntry({ botId: 'bot-docs' })],
    ['under the id of another card', hostEntry('goal-plan:p2', plan)],
    ['under the id of a card of the other kind', hostEntry('goal-rollup:p1', plan)],
    ['under an id a provider gave', { itemId: 'codex:thread:turn:1', body: plan }],
    ['under a random id', hostEntry('5b0d2c1e', plan)],
    [
      'of one kind shown as the other',
      hostEntry('goal-plan:p1', { ...plan, presentation: 'goal-rollup' })
    ],
    ['shown as no kind', hostEntry('goal-plan:p1', { ...plan, presentation: undefined })],
    [
      'shown as a kind this build has not',
      hostEntry('goal-plan:p1', { ...plan, presentation: 'goal-new' })
    ],
    [
      'next to another card',
      hostEntry('goal-plan:p1', {
        ...plan,
        ...goalUrgentBody({ botId: CHIEF, proposal: { id: 'p1', title: 'Proposal' } }),
        presentation: 'goal-plan'
      })
    ],
    ['next to a briefing', hostEntry('goal-plan:p1', { ...goalRollupBody(rollupCard()), ...plan })],
    ['with a sender', { ...planEntry(), body: { ...plan, from: { kind: 'agent' } } }],
    ['with work between agents', { ...planEntry(), body: { ...plan, orchestration: {} } }],
    ['with the start of an agent', { ...planEntry(), body: { ...plan, agentStart: true } }],
    ['with a failure', { ...planEntry(), body: { ...plan, failure: { code: 'new' } } }],
    ['from an agent of the bot’s', { ...planEntry(), agentId: 'agent-1' }],
    ['of no bot', { ...planEntry(), body: { ...plan, goalPlan: { planId: 'p1', actions: [] } } }],
    ['without its card', { ...planEntry(), body: { ...plan, goalPlan: undefined } }],
    ['in what someone says', { ...planEntry(), body: { ...plan, kind: 'message', role: 'user' } }],
    [
      'of a kind a phone is not sent',
      hostEntry(
        'goal-urgent:p1',
        goalUrgentBody({ botId: CHIEF, proposal: { id: 'p1', title: 'P' } })
      )
    ]
  ])('leave out one %s', (_what, item) => {
    expect(cards(planEntry())).toHaveLength(1)
    expect(cards(item)).toEqual([])
  })

  it.each<[string, object]>([
    [
      'a plan with an answer this build has not',
      {
        actions: [
          { ...proposalRef('p1'), action: 'accept' },
          { ...proposalRef('p2'), action: 'new' }
        ]
      }
    ],
    [
      'a plan with a line that names no proposal',
      {
        actions: [
          { ...proposalRef('p1'), action: 'accept' },
          { title: 'Proposal', action: 'accept' }
        ]
      }
    ],
    [
      'a plan longer than one card lists',
      {
        actions: Array.from({ length: 61 }, (_, index) => ({
          ...proposalRef(`p${index}`),
          action: 'accept'
        }))
      }
    ],
    ['a plan of nothing', { actions: [] }]
  ])('say only in words what is on %s', (_what, change) => {
    const text = 'Waiting for you to confirm. Hand over: Proposal p2 (Docs)'
    const entry = hostEntry('goal-plan:p1', { ...plan, text })
    const read = (words: string) =>
      cards({
        ...entry,
        body: { ...entry.body, text: words, goalPlan: { ...planCard(), ...change } }
      })
    expect(read(text)).toEqual([
      { id: 'knotport:goal-plan%3Ap1', at: 10, role: 'assistant', kind: 'goal_plan', text }
    ])
    const told = [{ ...onTheComputer.goal_plan, id: 'knotport:goal-plan%3Ap1' }]
    expect(read(' ')).toEqual(told)
    expect(read(MAIL)).toEqual(told)
    expect(read(`${'x'.repeat(11_999)}😀`)).toMatchObject([{ text: 'x'.repeat(11_999), cut: true }])
  })

  it('say only in words what is on a briefing of a kind this build has not', () => {
    const entry = rollupEntry()
    const goalRollup = { ...rollupCard(), briefing: 'evening' }
    expect(
      cards({ ...entry, body: { ...entry.body, text: 'Evening briefing', goalRollup } })
    ).toEqual([
      {
        id: 'knotport:goal-rollup%3Ar1',
        at: 10,
        role: 'assistant',
        kind: 'goal_rollup',
        text: 'Evening briefing'
      }
    ])
  })

  const line = proposalRef('p1')
  const assignee = { botId: 'bot-build', botName: MAIL }
  it.each<[string, AgentJournalRenderItem]>([
    ['what matters', rollupEntry({ summary: MAIL })],
    ['what was handled', rollupEntry({ handled: ['Sorted the inbox', MAIL], handledCount: 2 })],
    ['a title', rollupEntry({ rows: [line, proposalRef('p2', MAIL)] })],
    ['the name of a bot', rollupEntry({ rows: [{ ...line, botName: MAIL }] })],
    ['the name of the bot to do it', rollupEntry({ rows: [{ ...line, assignee }] })],
    ['a proposal like it', rollupEntry({ rows: [{ ...line, also: [proposalRef('p2', MAIL)] }] })],
    ['one of the rest', rollupEntry({ more: [proposalRef('p2', MAIL)] })],
    [
      'one put aside',
      rollupEntry({ filtered: [{ ...proposalRef('p2', MAIL), reason: 'routine' }] })
    ],
    [
      'a line of a plan',
      planEntry({ actions: [{ ...proposalRef('p1', MAIL), action: 'accept' }] })
    ],
    [
      'a proposal like one of a plan',
      planEntry({ actions: [{ ...line, also: [proposalRef('p2', MAIL)], action: 'snooze' }] })
    ],
    [
      'the name of the bot to do one of a plan',
      planEntry({ actions: [{ ...line, assignee, action: 'accept' }] })
    ],
    [
      'the end of a title too long to send',
      planEntry({
        actions: [
          {
            ...proposalRef('p1', `Private ${'x'.repeat(GATEWAY_THREAD_TEXT_LIMIT)}\n${MAIL}`),
            action: 'accept'
          }
        ]
      })
    ],
    [
      'the quiet mark',
      planEntry({ actions: [{ ...proposalRef('p1', 'NO_REPLY'), action: 'accept' }] })
    ]
  ])('say only that there is one when mail between agents is in %s', (_where, entry) => {
    const rows = cards(entry)
    const kind = entry.itemId.includes('plan') ? 'goal_plan' : 'goal_rollup'
    expect(rows).toEqual([{ ...onTheComputer[kind], id: entry.itemId }])
    expect(JSON.stringify(rows)).not.toMatch(/from:|Subject|Private|NO_REPLY/)
  })

  it('are whole when only a name next to a title reads like mail', () => {
    const actions: GoalPlanCard['actions'] = [{ ...line, botName: 'Status', action: 'accept' }]
    expect(cards(planEntry({ actions }))).toMatchObject([
      { text: 'Waiting for you to confirm. Go ahead: Proposal p1 (Status)', goalPlan: { actions } }
    ])
  })

  it('say only that there is one when the history cut it to fit', () => {
    const long = proposalRef('p1', `Private ${'x'.repeat(4000)} ${MAIL}`)
    for (const [kind, entry] of [
      ['goal_plan', planEntry({ actions: [{ ...long, action: 'accept' }] })],
      ['goal_rollup', rollupEntry({ rows: [long] })]
    ] as const) {
      const cut = shortenedAgentJournalItem(entry, 1500)!
      expect(cut).toMatchObject({ itemId: entry.itemId, shortened: true })
      expect(cards(cut)).toEqual([{ ...onTheComputer[kind], id: entry.itemId }])
      // Only the mark tells it from a whole one: it is under the same id, with all a card needs.
      const [unmarked] = cards({ ...cut, shortened: undefined })
      expect(unmarked!.goalPlan ?? unmarked!.goalRollup).toBeDefined()
    }
  })

  it('say of the ones in the fixture what a phone is to show', () => {
    const { items, messages } = goalCardsThread.onlyOnTheComputer
    expect(cards(...items)).toEqual(messages)
  })

  it('are left out where the chat was copied with them', () => {
    const inherited = new Set([planEntry().itemId])
    const rows = visibleThreadRows([planEntry(), rollupEntry()], null, { botId: CHIEF, inherited })
    expect(rows.map(({ kind }) => kind)).toEqual(['goal_rollup'])
  })

  it('cut the words of a long one, and nothing of the card', () => {
    const rows: GoalRollupRow[] = Array.from({ length: 24 }, (_, index) =>
      proposalRef(`p${index}`, `${'😀'.repeat(300)} ${index}`)
    )
    for (const shift of ['', 'x']) {
      const entry = rollupEntry({
        rows: [{ ...rows[0]!, title: `${shift}${rows[0]!.title}` }, ...rows.slice(1)]
      })
      const [row] = cards(entry)
      expect(row).toMatchObject({ cut: true, goalRollup: { rows: { length: 24 } } })
      expect(row!.text.length).toBeGreaterThanOrEqual(GATEWAY_THREAD_TEXT_LIMIT - 1)
      expect(row!.text.length).toBeLessThanOrEqual(GATEWAY_THREAD_TEXT_LIMIT)
      expect(row!.text.isWellFormed()).toBe(true)
    }
  })

  it('leave the whole card out once it is too big, so no part of a plan is confirmed for all of it', () => {
    const sized = (length: number) => {
      const card = planCard({ actions: [{ ...proposalRef('p1', ''), action: 'accept' }] })
      const room = length - JSON.stringify({ goalPlan: card }).length
      return planEntry({ actions: [{ ...proposalRef('p1', 'x'.repeat(room)), action: 'accept' }] })
    }
    const [whole] = cards(sized(GATEWAY_GOAL_CARD_LIMIT))
    expect(whole!.goalPlan!.actions).toHaveLength(1)
    const [left] = cards(sized(GATEWAY_GOAL_CARD_LIMIT + 1))
    expect(left).not.toHaveProperty('goalPlan')
    expect(left).toMatchObject({ kind: 'goal_plan', cut: true })
    // An urgent briefing names one of its proposals, so its words can be short when it is not.
    const urgent = { ...proposalRef('p0', 'Free space on the build disk'), botName: 'Build' }
    expect(
      cards(
        rollupEntry(
          {
            rollupId: 'rollup-big',
            briefing: 'urgent',
            rows: [urgent, proposalRef('p1', 'x'.repeat(GATEWAY_GOAL_CARD_LIMIT))]
          },
          1_800_000_600_000
        )
      )
    ).toEqual([goalCardsThread.tooBigToSendWhole])
  })
})
