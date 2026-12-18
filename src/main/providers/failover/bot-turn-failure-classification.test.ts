import { describe, expect, it } from 'vitest'
import { BotTurnFailureError } from '../../../shared/bots/bot-turn-failure'
import { UnsupportedConfinedBotAgentError } from '../../bots/shared-groups/non-owner-confinement-enforcement'
import {
  botTurnFailureCause,
  classifyBotTurnFailure,
  classifyBotTurnFailureEvidence
} from './bot-turn-failure-classification'

const NOW = Date.UTC(2026, 11, 18, 10, 0)
const RESET = NOW + 2 * 60 * 60_000

describe('classifyBotTurnFailure', () => {
  it('reads a spent quota from the typed kind, the legacy sentence, or the provider words', () => {
    expect(
      classifyBotTurnFailure(
        new BotTurnFailureError({ kind: 'usageLimitReached', resetsAt: RESET }),
        NOW
      )
    ).toEqual({ kind: 'quota', resetsAt: RESET })
    expect(classifyBotTurnFailure(new Error('Bot turn failed: usageLimitReached'), NOW)).toEqual({
      kind: 'quota'
    })
    expect(
      classifyBotTurnFailure(new Error('Provider usageLimitReached for account'), NOW)
    ).toEqual({ kind: 'quota' })
    expect(
      classifyBotTurnFailure(
        new BotTurnFailureError({
          kind: 'providerRejected',
          detail: 'You have exceeded your current quota'
        }),
        NOW
      )
    ).toEqual({ kind: 'quota' })
  })

  it('reads throttling from a 429 or its words, and an outage from a 5xx, a typed kind, or network words', () => {
    expect(
      classifyBotTurnFailure(
        new BotTurnFailureError({ kind: 'providerRejected', status: 429 }),
        NOW
      )
    ).toEqual({ kind: 'throttle' })
    expect(classifyBotTurnFailure(new Error('429 Too Many Requests'), NOW)).toEqual({
      kind: 'throttle'
    })
    expect(
      classifyBotTurnFailure(
        new BotTurnFailureError({ kind: 'providerResponseFailed', status: 503 }),
        NOW
      )
    ).toEqual({ kind: 'transient' })
    expect(
      classifyBotTurnFailure(
        new BotTurnFailureError({ kind: 'providerRejected', status: 502 }),
        NOW
      )
    ).toEqual({ kind: 'transient' })
    expect(
      classifyBotTurnFailure(new BotTurnFailureError({ kind: 'providerUnavailable' }), NOW)
    ).toEqual({ kind: 'transient' })
    for (const words of [
      'fetch failed',
      'read ECONNRESET',
      'Request timed out after 60s',
      'getaddrinfo ENOTFOUND api.example.test',
      'Network connection reset'
    ]) {
      expect(classifyBotTurnFailure(new Error(words), NOW)).toEqual({ kind: 'transient' })
    }
  })

  it('reads an account that must sign in again and an agent that could not start', () => {
    expect(classifyBotTurnFailure(new BotTurnFailureError({ kind: 'notSignedIn' }), NOW)).toEqual({
      kind: 'auth'
    })
    expect(classifyBotTurnFailure(new Error('Bot turn failed: notSignedIn'), NOW)).toEqual({
      kind: 'auth'
    })
    expect(
      classifyBotTurnFailure(new Error('Claude is not signed in. Run claude login first.'), NOW)
    ).toEqual({ kind: 'auth' })
    expect(classifyBotTurnFailure(new BotTurnFailureError({ kind: 'cliMissing' }), NOW)).toEqual({
      kind: 'start-failed'
    })
    expect(
      classifyBotTurnFailure(
        new BotTurnFailureError({ kind: 'providerStartFailed', detail: 'spawn codex ENOENT' }),
        NOW
      )
    ).toEqual({ kind: 'start-failed' })
    expect(classifyBotTurnFailure(new Error('spawn gemini ENOENT'), NOW)).toEqual({
      kind: 'start-failed'
    })
  })

  it('never fails over on a Stop, a policy refusal, a turn whose tools may have acted, or an unknown crash', () => {
    const aborted = Object.assign(new Error('Bot turn failed: usageLimitReached'), {
      name: 'AbortError'
    })
    expect(classifyBotTurnFailure(aborted, NOW)).toBeNull()
    expect(classifyBotTurnFailure(new Error('Bot turn aborted'), NOW)).toBeNull()
    expect(
      classifyBotTurnFailure(new Error('Bot turn refused: usage limit reached'), NOW)
    ).toBeNull()
    expect(classifyBotTurnFailure(new UnsupportedConfinedBotAgentError('gemini'), NOW)).toBeNull()
    expect(
      classifyBotTurnFailureEvidence(
        { code: 'CONFINED_AGENT_UNSUPPORTED', text: 'usage limit reached' },
        NOW
      )
    ).toBeNull()
    expect(
      classifyBotTurnFailureEvidence({ name: 'BotSessionRefusedError', text: 'rate limit' }, NOW)
    ).toBeNull()
    for (const kind of ['cancelled', 'chatClosed', 'hostStopped', 'commandRefused', 'queueFull']) {
      expect(
        classifyBotTurnFailure(
          new BotTurnFailureError({ kind, detail: 'usage limit reached' }),
          NOW
        )
      ).toBeNull()
    }
    const acted = new BotTurnFailureError({ kind: 'usageLimitReached', toolsRan: true })
    expect(classifyBotTurnFailure(acted, NOW)).toBeNull()
    // The words a person reads still name the cause of a turn that may not move.
    expect(botTurnFailureCause({ failureKind: 'usageLimitReached', toolsRan: true }, NOW)).toEqual({
      kind: 'quota'
    })
    expect(classifyBotTurnFailure(new Error('Cannot read properties of undefined'), NOW)).toBeNull()
    expect(
      classifyBotTurnFailure(
        new Error('Knotport runtime and local agent settings unavailable'),
        NOW
      )
    ).toBeNull()
  })
})
