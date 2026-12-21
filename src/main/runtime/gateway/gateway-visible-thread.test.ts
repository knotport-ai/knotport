import { expect, it } from 'vitest'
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
