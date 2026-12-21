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
