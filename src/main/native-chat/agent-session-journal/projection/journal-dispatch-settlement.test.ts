import { expect, it } from 'vitest'
import { agentSessionFailureFact } from '../../../../shared/agent-session/failures/agent-session-failure'
import { queuedHandOffOutcome } from './journal-dispatch-settlement'

it('returns a reconnect refusal only with proof that the agent did not receive it', () => {
  const uncertain = {
    reason: null,
    handoverRecorded: true as const,
    handedOverAt: 1,
    rejection: agentSessionFailureFact('brokerReconnect')
  }
  expect(queuedHandOffOutcome(uncertain)).toBe('inDoubt')
  const refused = {
    ...uncertain,
    rejection: agentSessionFailureFact('brokerReconnect', { neverReachedAgent: true })
  }
  expect(queuedHandOffOutcome(refused)).toBe('returned')
  expect(
    queuedHandOffOutcome({ ...refused, answeredInTurn: { turnItemId: 'turn', via: 'steer' } })
  ).toBe('inDoubt')
  expect(
    queuedHandOffOutcome({
      ...refused,
      rejection: agentSessionFailureFact('notDelivered', { neverReachedAgent: true })
    })
  ).toBe('waiting')
})
