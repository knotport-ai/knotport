import { describe, expect, it } from 'vitest'
import { classifyDispatchRejection } from '../requests/structured-agent-session-dispatch-rejection'
import {
  agentSessionFailureFact,
  isSubmissionRejectionFact,
  providerDiagnostic,
  type SubmissionRejectionFact
} from './agent-session-failure'
import { agentSessionFailureWords } from './agent-session-failure-words'

const NETWORK_SIGN_IN =
  "Antigravity couldn't reach Google to refresh its sign-in (network). Knotport retries when the connection is back."

describe('an agent unavailable for now', () => {
  it('can be why a message was not sent: a start the network kept from signing in', () => {
    const rejection: SubmissionRejectionFact = agentSessionFailureFact('providerUnavailable', {
      detail: providerDiagnostic(NETWORK_SIGN_IN, 'person')
    })
    expect(isSubmissionRejectionFact(rejection)).toBe(true)
    expect(
      agentSessionFailureWords(rejection, { surface: 'rejection', agentName: 'Antigravity' })
    ).toMatchObject({ reason: NETWORK_SIGN_IN, rejection: { kind: 'providerUnavailable' } })
    expect(classifyDispatchRejection({ reason: null, rejection })).toMatchObject({
      category: 'startFailed',
      verdict: 'failure',
      kind: 'providerUnavailable'
    })
  })

  it('keeps its busy-service words without a sentence written for a person', () => {
    const busy = agentSessionFailureWords(agentSessionFailureFact('providerUnavailable'), {
      surface: 'row',
      agentName: 'Codex'
    })
    expect(busy.text).toBe(
      "Codex couldn't respond because the service is busy. Pick another model, or wait a little and send again."
    )
    const logged = agentSessionFailureWords(
      agentSessionFailureFact('providerUnavailable', {
        detail: providerDiagnostic('HTTP 503 from upstream', 'log')
      }),
      { surface: 'row', agentName: 'Codex' }
    )
    expect(logged.text).toBe(busy.text)
  })
})
