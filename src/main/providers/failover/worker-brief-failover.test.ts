import { describe, expect, it, vi } from 'vitest'
import {
  agentSessionFailureFact,
  providerDiagnostic
} from '../../../shared/agent-session/failures/agent-session-failure'
import { agentSessionFailureWords } from '../../../shared/agent-session/failures/agent-session-failure-words'
import type { AgentJournalSubmission } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { preambleDispatchState } from '../../runtime/rpc/methods/orchestration/structured-workers/orchestration-structured-worker-session'
import { refusedBriefLimit, sendBriefMovingOffLimits } from './worker-brief-failover'

/** What the host records for a brief its agent refused with `words`, read as the start reads it. */
function refusedBrief(words: string): () => Promise<'accepted'> {
  const submission = {
    dispatchState: 'rejected',
    ...agentSessionFailureWords(
      agentSessionFailureFact('providerRejected', { detail: providerDiagnostic(words, 'person') }),
      { agentName: 'Claude', surface: 'rejection' }
    )
  } as unknown as AgentJournalSubmission
  return async () => preambleDispatchState(submission) as 'accepted'
}

const CLAUDE_LIMIT = "You've hit your weekly limit · resets 3pm (America/Los_Angeles)"

describe('worker brief failover', () => {
  it('reads a brief refused with a usage limit as that limit, and nothing else as one', async () => {
    const limited = await refusedBrief(CLAUDE_LIMIT)().catch((error: unknown) => error)
    expect(refusedBriefLimit(limited, Date.UTC(2026, 11, 11, 1, 35))).toEqual({
      kind: 'quota',
      resetsAt: Date.UTC(2026, 11, 11, 23, 0)
    })
    const crashed = await refusedBrief('claude exited (code 1): Bun v1.4.6')().catch(
      (error: unknown) => error
    )
    expect(refusedBriefLimit(crashed)).toBeNull()
    expect(refusedBriefLimit(new Error(CLAUDE_LIMIT))).toBeNull()
  })

  it('moves the worker and sends the brief again after a limit refusal', async () => {
    const send = vi
      .fn<() => Promise<'accepted'>>()
      .mockImplementationOnce(refusedBrief(CLAUDE_LIMIT))
      .mockResolvedValue('accepted')
    const moveOff = vi.fn().mockResolvedValue(true)

    await expect(sendBriefMovingOffLimits(send, moveOff)).resolves.toBe('accepted')
    expect(send).toHaveBeenCalledTimes(2)
    expect(moveOff).toHaveBeenCalledWith(expect.objectContaining({ kind: 'quota' }))
  })

  it('lets the start fail when the refusal is no limit, no agent can take it, or it keeps moving', async () => {
    const crash = vi.fn(refusedBrief('claude exited (code 1)'))
    const neverMoved = vi.fn()
    await expect(sendBriefMovingOffLimits(crash, neverMoved)).rejects.toThrow(
      'dispatch preamble was not delivered'
    )
    expect(neverMoved).not.toHaveBeenCalled()

    const limited = vi.fn(refusedBrief(CLAUDE_LIMIT))
    await expect(sendBriefMovingOffLimits(limited, async () => false)).rejects.toThrow(
      'dispatch preamble was not delivered'
    )
    expect(limited).toHaveBeenCalledTimes(1)

    const everyAgentLimited = vi.fn(refusedBrief(CLAUDE_LIMIT))
    await expect(sendBriefMovingOffLimits(everyAgentLimited, async () => true)).rejects.toThrow(
      'dispatch preamble was not delivered'
    )
    expect(everyAgentLimited).toHaveBeenCalledTimes(4)
  })
})
