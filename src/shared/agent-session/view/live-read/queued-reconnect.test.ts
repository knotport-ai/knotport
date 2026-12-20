import { expect, it } from 'vitest'
import { reconnectAttempt } from './queued-reconnect.test-fixture'
import {
  EMPTY_STRUCTURED_AGENT_SESSION,
  reduceStructuredAgentSession,
  type StructuredAgentSessionState
} from './structured-agent-session-reducer'
import { projectStructuredAgentSessionMessages } from '../structured-agent-session-message-projection'

function initial(): StructuredAgentSessionState {
  return {
    ...EMPTY_STRUCTURED_AGENT_SESSION,
    epoch: 'epoch',
    status: 'ready',
    working: true,
    items: Array.from({ length: 480 }, (_, i) => ({
      sequence: i + 1,
      itemId: `row-${i}`,
      revision: 1,
      observedAt: i,
      body: {
        kind: 'message',
        role: i % 2 ? 'assistant' : 'user',
        blocks: [{ type: 'text', text: `Message ${i}` }]
      }
    }))
  }
}
const attempt = (sequence: number, rejected: boolean) =>
  reconnectAttempt('session', 'epoch', 'running', sequence, sequence * 50, rejected)
it('keeps 240 turns visible through 5,701 failed handoffs of the same queued message', () => {
  let state = initial()
  for (let i = 0; i < 5701; i++) {
    const sequence = 481 + 2 * i
    for (const rejected of [false, true]) {
      state = reduceStructuredAgentSession(state, {
        type: 'event',
        event: attempt(sequence, rejected)
      })
    }
    if (i === 1199 || i === 3283 || i === 5700) {
      const drawn = projectStructuredAgentSessionMessages(state.items, [], state.submissions)
      expect(drawn.length).toBe(480)
      expect(drawn.at(-1)?.id).toBe('row-479')
      expect(state.items.length).toBeLessThanOrEqual(481)
      expect(state.submissions.length).toBeLessThanOrEqual(256)
      expect(state.status).toBe('ready')
      expect(state.queuedMessages?.[0]?.messageId).toBe('next')
      expect(state.cursor?.sequence).toBe(sequence + 1)
    }
  }
}, 30000)

it('keeps overlapping history across a retry-only snapshot without crossing a journal reset', () => {
  const state = { ...initial(), cursor: { epoch: 'epoch', sequence: 481 } }
  const event = attempt(481, true)
  const { cursor, items, submissions, removedItemIds } = event.batch
  const page = {
    epoch: 'epoch',
    sessionId: 'session',
    direction: 'tail' as const,
    hasOlder: true,
    hasNewer: false,
    items,
    submissions,
    removedItemIds,
    window: { oldest: cursor, newest: cursor, nextCursor: cursor }
  }
  const snapshot = { type: 'snapshot' as const, page, sessionId: 'session', fence: 1 }
  const resumed = reduceStructuredAgentSession(state, { type: 'event', event: snapshot })
  expect(resumed.items).toEqual(state.items)
  expect(resumed.cursor).toEqual(cursor)
  const replaced = reduceStructuredAgentSession(state, {
    type: 'event',
    event: { ...snapshot, page: { ...page, epoch: 'other' } }
  })
  expect(replaced.items).toEqual(items)
})

it('retains direct failures, ambiguous deliveries and unrelated user messages', () => {
  const event = attempt(481, true)
  const send = event.batch.submissions[0]!
  for (const changed of [
    { queuedMessageId: undefined },
    { rejection: undefined },
    { dispatchState: 'unknown' as const },
    { answeredInTurn: { via: 'steer' as const, turnItemId: 'turn' } }
  ]) {
    const state = reduceStructuredAgentSession(initial(), {
      type: 'event',
      event: { ...event, batch: { ...event.batch, submissions: [{ ...send, ...changed }] } }
    })
    expect(state.items.at(-1)?.itemId).toBe(event.batch.items[0]?.itemId)
  }
})
