import { afterEach, expect, it, vi } from 'vitest'
import { structuredAgentSessionStopControl } from '../../../../../../../shared/agent-session/view/structured-agent-session-stop-control'
import type { AgentJournalCursor } from '../../../../../../../shared/agent-session/journal/agent-session-journal-identity'
import type { AgentJournalSubmission } from '../../../../../../../shared/agent-session/journal/agent-session-journal-types'
import {
  resetStructuredAgentSessionSendsForTests,
  sendStructuredAgentSessionMessage,
  settleStructuredAgentSessionSendsFromJournal
} from './structured-agent-session-message-sender'
import {
  getStructuredAgentSessionPendingSends,
  subscribeToStructuredAgentSessionPendingSends
} from './structured-agent-session-pending-sends'
import { noteStructuredAgentSessionFence } from './structured-agent-session-send-attempt'
import { structuredAgentSessionSendAwaitsHost } from './structured-agent-session-send-awaits-host'

const mocks = vi.hoisted(() => ({ call: vi.fn() }))
vi.mock('../../../../../runtime/native-chat/requests/structured-agent-session-call', () => ({
  callStructuredAgentSession: mocks.call
}))

const SESSION = 'session-1'
const at = (sequence: number, epoch = 'e'): AgentJournalCursor => ({ epoch, sequence })

afterEach(resetStructuredAgentSessionSendsForTests)

function offersStop(cursor: AgentJournalCursor | null, isWorking: boolean): boolean {
  return structuredAgentSessionStopControl({
    published: true,
    host: { stopsConversation: true, stop: vi.fn() },
    transportState: { turnId: null, isWorking },
    sends: {
      sending: structuredAgentSessionSendAwaitsHost(
        getStructuredAgentSessionPendingSends(SESSION),
        cursor
      ),
      stopSends: vi.fn()
    }
  }).canStop
}

it('offers Stop without a gap when the reply lands before the read that reports the work', async () => {
  let answer: (value: unknown) => void = () => {}
  mocks.call.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
  noteStructuredAgentSessionFence(SESSION, 1)
  const offered: boolean[] = []
  // The chat view watches its sends, so an acknowledged one stays until the read has it.
  const unsubscribe = subscribeToStructuredAgentSessionPendingSends(SESSION, () =>
    offered.push(offersStop(at(4), false))
  )
  const sent = sendStructuredAgentSessionMessage({
    sessionId: SESSION,
    target: { kind: 'local' },
    text: 'Polish this line.',
    attachments: []
  })!
  await vi.waitFor(() => expect(mocks.call).toHaveBeenCalled())
  const submission: AgentJournalSubmission = {
    clientMessageId: sent.clientMessageId,
    fence: 1,
    payloadFingerprint: 'f',
    dispatchState: 'pending',
    providerItemId: null,
    reason: null,
    submittedAt: 1,
    resolvedAt: null
  }
  answer({
    ok: true,
    replayed: false,
    fence: 1,
    cursor: at(5),
    value: { clientMessageId: sent.clientMessageId, submission }
  })
  await expect(sent.outcome).resolves.toBe('recorded')
  expect(getStructuredAgentSessionPendingSends(SESSION)[0]?.phase).toBe('recorded')
  expect(offered.length).toBeGreaterThan(1)
  expect(offered).not.toContain(false)

  // The read catches up and reports the work itself; the settled send then goes.
  expect(offersStop(at(5), true)).toBe(true)
  settleStructuredAgentSessionSendsFromJournal(SESSION, [submission], [], at(5))
  expect(getStructuredAgentSessionPendingSends(SESSION)).toEqual([])
  expect(offersStop(at(5), true)).toBe(true)
  // Nothing of the send holds Stop once the turn is over.
  expect(offersStop(at(9), false)).toBe(false)
  unsubscribe()
})

it('waits only for a send whose recorded point the read has not reached', () => {
  const entry = (
    phase: 'sending' | 'recorded' | 'unconfirmed',
    recordedCursor?: AgentJournalCursor
  ) => [{ phase, recordedCursor }]
  expect(structuredAgentSessionSendAwaitsHost([], at(1))).toBe(false)
  expect(structuredAgentSessionSendAwaitsHost(entry('sending'), at(9))).toBe(true)
  expect(structuredAgentSessionSendAwaitsHost(entry('recorded', at(5)), at(4))).toBe(true)
  expect(structuredAgentSessionSendAwaitsHost(entry('recorded', at(5)), at(5))).toBe(false)
  // Without a recorded point no read could ever end the wait.
  expect(structuredAgentSessionSendAwaitsHost(entry('recorded'), at(4))).toBe(false)
  expect(structuredAgentSessionSendAwaitsHost(entry('unconfirmed'), at(4))).toBe(false)
})
