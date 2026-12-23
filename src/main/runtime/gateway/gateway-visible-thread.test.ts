import { expect, it } from 'vitest'
import type {
  AgentJournalRenderItem,
  AgentJournalTurnLifecycle
} from '../../../shared/agent-session/journal/agent-session-journal-types'
import { selectStructuredAgentSettledTurns } from '../../../shared/agent-session/view/structured-agent-session-turn-timing'
import { formatNativeChatTurnStatusLabel } from '../../../shared/native-chat/transcript/turns/native-chat-turn-status'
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
