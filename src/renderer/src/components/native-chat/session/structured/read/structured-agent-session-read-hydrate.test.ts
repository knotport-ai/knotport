import { expect, it, vi } from 'vitest'
import { reconnectAttempt } from '../../../../../../../shared/agent-session/view/live-read/queued-reconnect.test-fixture'
import {
  EMPTY_STRUCTURED_AGENT_SESSION,
  reduceStructuredAgentSession
} from '../../../../../../../shared/agent-session/view/live-read/structured-agent-session-reducer'
import { callStructuredAgentSession } from '@/runtime/native-chat/requests/structured-agent-session-call'
import { createStructuredAgentSessionReadHydrate } from './structured-agent-session-read-hydrate'

vi.mock('@/runtime/native-chat/requests/structured-agent-session-call', () => ({
  callStructuredAgentSession: vi.fn()
}))

it.each([true, false])(
  'pages through retry history without losing the live cursor (pending %s)',
  async (pending) => {
    const call = vi.mocked(callStructuredAgentSession)
    for (const sequence of [15, 13, 11]) {
      const { batch } = reconnectAttempt('chat', 'epoch', 'turn', sequence, 1, true)
      const { cursor } = batch
      const next = reconnectAttempt('chat', 'epoch', 'turn', 17, 2, false).batch
      const inFlight = sequence === 15 && pending
      const visible = sequence === 11
      call.mockResolvedValueOnce({
        ok: true,
        page: {
          sessionId: 'chat',
          epoch: 'epoch',
          working: true,
          hasOlder: !visible,
          hasNewer: false,
          items: visible
            ? [{ ...batch.items[0], itemId: 'real-message' }]
            : inFlight
              ? [...batch.items, ...next.items]
              : batch.items,
          submissions: visible
            ? []
            : inFlight
              ? [...batch.submissions, ...next.submissions]
              : batch.submissions,
          removedItemIds: [],
          window: { newest: cursor, oldest: cursor, nextCursor: cursor },
          liveCursor: inFlight ? next.cursor : cursor
        }
      })
    }
    let state = EMPTY_STRUCTURED_AGENT_SESSION
    const hydrate = createStructuredAgentSessionReadHydrate({
      target: { kind: 'local' },
      sessionId: 'chat',
      getState: () => state,
      setProviderSession: () => {},
      apply: (action) => {
        state = reduceStructuredAgentSession(state, action)
      }
    })
    await hydrate(() => false)
    expect(state.items.map((item) => item.sequence)).toEqual(pending ? [12, 17] : [12])
    expect(state.cursor?.sequence).toBe(pending ? 17 : 16)
    expect(state.hasOlder).toBe(false)
  }
)
