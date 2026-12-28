import { describe, expect, it } from 'vitest'
import {
  nativeChatStepDensity,
  normalizeNativeChatAppearanceSettings,
  resetNativeChatAppearanceSettings,
  resolveNativeChatAppearanceSettings
} from './native-chat-appearance-settings'

describe('native chat appearance lineHeight persistence', () => {
  it('omits the default and clamps, rounds, and rejects invalid values', () => {
    expect(normalizeNativeChatAppearanceSettings({ lineHeight: 1.5 })).toBeUndefined()
    expect(normalizeNativeChatAppearanceSettings({ lineHeight: 1.504 })).toBeUndefined()
    expect(normalizeNativeChatAppearanceSettings({ lineHeight: Number.NaN })).toBeUndefined()
    expect(
      normalizeNativeChatAppearanceSettings({ lineHeight: Number.POSITIVE_INFINITY })
    ).toBeUndefined()
    expect(normalizeNativeChatAppearanceSettings({ lineHeight: '1.8' })).toBeUndefined()

    expect(normalizeNativeChatAppearanceSettings({ lineHeight: 0.5 })).toEqual({ lineHeight: 1.2 })
    expect(normalizeNativeChatAppearanceSettings({ lineHeight: 4 })).toEqual({ lineHeight: 2.2 })
    expect(normalizeNativeChatAppearanceSettings({ lineHeight: 1.666 })).toEqual({
      lineHeight: 1.67
    })
  })

  it('resolves defaults and resets lineHeight while keeping unknown future keys', () => {
    expect(resolveNativeChatAppearanceSettings(undefined).lineHeight).toBe(1.5)
    expect(resolveNativeChatAppearanceSettings({ lineHeight: 1.8 }).lineHeight).toBe(1.8)

    const withFutureKey = normalizeNativeChatAppearanceSettings({
      lineHeight: 1.8,
      fontSize: 15,
      futureSetting: 'keep'
    })
    expect(withFutureKey).toEqual({
      lineHeight: 1.8,
      fontSize: 15,
      futureSetting: 'keep'
    })
    expect(resetNativeChatAppearanceSettings(withFutureKey)).toEqual({
      futureSetting: 'keep'
    })
  })
})

describe('native chat streaming text', () => {
  it('defaults to the soft edge and keeps only a known other choice', () => {
    expect(resolveNativeChatAppearanceSettings(undefined).streamingText).toBe('soft-edge')
    expect(normalizeNativeChatAppearanceSettings({ streamingText: 'soft-edge' })).toBeUndefined()
    expect(normalizeNativeChatAppearanceSettings({ streamingText: 'sparkle' })).toBeUndefined()
    const chosen = normalizeNativeChatAppearanceSettings({ streamingText: 'off', fontSize: 15 })
    expect(chosen).toEqual({ streamingText: 'off', fontSize: 15 })
    expect(resetNativeChatAppearanceSettings(chosen)).toBeUndefined()
  })
})

describe('how much of a run of steps shows', () => {
  it('is the summary unless every step was asked for', () => {
    expect(nativeChatStepDensity({ nativeChatStepDensity: 'every-step' })).toBe('every-step')
    for (const settings of [
      null,
      {},
      { nativeChatStepDensity: 'summary' },
      { nativeChatStepDensity: 'compact' }
    ]) {
      expect(nativeChatStepDensity(settings)).toBe('summary')
    }
  })
})
