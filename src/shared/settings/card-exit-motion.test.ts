import { describe, expect, it } from 'vitest'
import {
  cardExitEffectFor,
  cardExitMotionUpdates,
  normalizeCardExitCancelEffect,
  normalizeCardExitMotion
} from './card-exit-motion'
import { getDefaultSettings } from '../knotport-profiles/constants'

describe('card exit motion mapping', () => {
  it('peels Done and Hide and burns Cancel and Dismiss by default', () => {
    const defaults = getDefaultSettings('/fixture-home')
    expect(cardExitEffectFor('done', defaults, false)).toBe('peel')
    expect(cardExitEffectFor('hide', defaults, false)).toBe('peel')
    expect(cardExitEffectFor('cancel', defaults, false)).toBe('burn')
    expect(cardExitEffectFor('dismiss', defaults, false)).toBe('burn')
  })

  it.each(['burn', 'plume', 'blocks'] as const)(
    'uses the chosen %s for Cancel and Dismiss while Done keeps peeling',
    (effect) => {
      const preferences = { cardExitMotion: 'expressive', cardExitCancelEffect: effect }
      expect(cardExitEffectFor('cancel', preferences, false)).toBe(effect)
      expect(cardExitEffectFor('dismiss', preferences, false)).toBe(effect)
      expect(cardExitEffectFor('done', preferences, false)).toBe('peel')
    }
  )

  it('peels every close when Subtle is chosen, whatever the cancel effect', () => {
    const preferences = { cardExitMotion: 'subtle', cardExitCancelEffect: 'blocks' }
    for (const action of ['done', 'hide', 'cancel', 'dismiss'] as const) {
      expect(cardExitEffectFor(action, preferences, false)).toBe('peel')
    }
  })

  it('fades every close when Off is chosen', () => {
    const preferences = { cardExitMotion: 'off', cardExitCancelEffect: 'burn' }
    for (const action of ['done', 'hide', 'cancel', 'dismiss'] as const) {
      expect(cardExitEffectFor(action, preferences, false)).toBe('fade')
    }
  })

  it('fades every close under reduced motion, overriding Expressive and Subtle', () => {
    for (const motion of ['expressive', 'subtle', 'off']) {
      for (const action of ['done', 'hide', 'cancel', 'dismiss'] as const) {
        expect(
          cardExitEffectFor(action, { cardExitMotion: motion, cardExitCancelEffect: 'plume' }, true)
        ).toBe('fade')
      }
    }
  })

  it('slides a wide row away whatever the effect, and fades it under Off or reduced motion', () => {
    for (const motion of ['expressive', 'subtle']) {
      for (const effect of ['burn', 'plume', 'blocks']) {
        const preferences = { cardExitMotion: motion, cardExitCancelEffect: effect }
        for (const action of ['done', 'hide', 'cancel', 'dismiss'] as const) {
          expect(cardExitEffectFor(action, preferences, false, 'wide-row')).toBe('slide')
          expect(cardExitEffectFor(action, preferences, true, 'wide-row')).toBe('fade')
        }
      }
    }
    expect(cardExitEffectFor('cancel', { cardExitMotion: 'off' }, false, 'wide-row')).toBe('fade')
    // A card keeps the owner's effect.
    expect(cardExitEffectFor('cancel', null, false, 'card')).toBe('burn')
  })

  it('treats a missing or unknown setting as the default', () => {
    expect(cardExitEffectFor('cancel', null, false)).toBe('burn')
    expect(cardExitEffectFor('cancel', { cardExitMotion: 'loud' }, false)).toBe('burn')
    expect(cardExitEffectFor('cancel', { cardExitCancelEffect: 'confetti' }, false)).toBe('burn')
  })
})

describe('card exit motion settings', () => {
  it('reads a new profile, which has neither key yet, as Expressive with Burn', () => {
    const defaults = getDefaultSettings('/fixture-home')
    expect(normalizeCardExitMotion(defaults.cardExitMotion)).toBe('expressive')
    expect(normalizeCardExitCancelEffect(defaults.cardExitCancelEffect)).toBe('burn')
  })

  it('keeps known values and replaces anything else with the default', () => {
    expect(normalizeCardExitMotion('subtle')).toBe('subtle')
    expect(normalizeCardExitMotion('off')).toBe('off')
    expect(normalizeCardExitMotion(42)).toBe('expressive')
    expect(normalizeCardExitCancelEffect('blocks')).toBe('blocks')
    expect(normalizeCardExitCancelEffect('plume')).toBe('plume')
    expect(normalizeCardExitCancelEffect(undefined)).toBe('burn')
  })

  it('normalizes only the exit-motion keys a write carries', () => {
    expect(cardExitMotionUpdates({})).toEqual({})
    expect(cardExitMotionUpdates({ cardExitMotion: 'off' })).toEqual({ cardExitMotion: 'off' })
    expect(cardExitMotionUpdates({ cardExitCancelEffect: 'sparkle' })).toEqual({
      cardExitCancelEffect: 'burn'
    })
  })
})
