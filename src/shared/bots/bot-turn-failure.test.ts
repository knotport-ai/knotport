import { describe, expect, it } from 'vitest'
import { BotTurnFailureError, botTurnFailureKindOf, readBotTurnFailure } from './bot-turn-failure'

const RESETS_AT = 1_765_303_600_000

describe('BotTurnFailureError', () => {
  it('keeps the failure sentence older readers match on and carries the typed facts beside it', () => {
    const typed = new BotTurnFailureError({
      kind: 'usageLimitReached',
      detail: "You've hit your weekly limit",
      status: 429,
      resetsAt: RESETS_AT,
      toolsRan: true
    })
    expect(typed.message).toBe('Bot turn failed: usageLimitReached')
    expect(typed.name).toBe('BotTurnFailureError')
    expect(readBotTurnFailure(typed)).toEqual({
      message: 'Bot turn failed: usageLimitReached',
      name: 'BotTurnFailureError',
      kind: 'usageLimitReached',
      detail: "You've hit your weekly limit",
      status: 429,
      resetsAt: RESETS_AT,
      toolsRan: true
    })
    expect(new BotTurnFailureError().message).toBe('Bot turn failed')
    expect(new BotTurnFailureError({}, 'Own words').message).toBe('Own words')
    expect(new BotTurnFailureError({ kind: 'notSignedIn' }).toolsRan).toBe(false)
  })

  it('reads a plain error by its sentence and fields, and an unknown value by its words alone', () => {
    expect(readBotTurnFailure(new Error('Bot turn failed: notSignedIn'))).toEqual({
      message: 'Bot turn failed: notSignedIn',
      name: 'Error',
      kind: 'notSignedIn'
    })
    const refused = Object.assign(new Error('refused'), {
      code: 'CONFINED_AGENT_UNSUPPORTED',
      status: 503,
      toolsRan: true
    })
    expect(readBotTurnFailure(refused)).toEqual({
      message: 'refused',
      name: 'Error',
      code: 'CONFINED_AGENT_UNSUPPORTED',
      status: 503,
      toolsRan: true
    })
    expect(
      readBotTurnFailure({ kind: 'usageLimitReached', detail: 'Quota exceeded' })
    ).toMatchObject({ kind: 'usageLimitReached', detail: 'Quota exceeded' })
    expect(readBotTurnFailure('usage limit')).toEqual({ message: 'usage limit' })
    expect(readBotTurnFailure(undefined)).toEqual({ message: '' })
  })

  it('parses a kind out of the failure sentence or a bare kind, and nothing else', () => {
    expect(botTurnFailureKindOf('Bot turn failed: cliMissing')).toBe('cliMissing')
    expect(botTurnFailureKindOf('  providerStartFailed ')).toBe('providerStartFailed')
    expect(botTurnFailureKindOf('Bot turn failed: notAKind')).toBeUndefined()
    expect(botTurnFailureKindOf('Bot turn failed')).toBeUndefined()
    expect(botTurnFailureKindOf('Provider usageLimitReached for account')).toBeUndefined()
  })
})
