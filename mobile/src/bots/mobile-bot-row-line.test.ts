import { describe, expect, it } from 'vitest'
import type { NamedUsageLimitStop } from '../../../src/shared/bots/bot-usage-limit-stop'
import type { Translate } from '../i18n/mobile-i18n'
import { mobileBotRowLimitText, mobileBotRowLineText } from './mobile-bot-row-line'
import { mobileUsageLimitStopText } from './mobile-usage-limit-copy'

const NOW = 1_765_300_000_000
const stop: NamedUsageLimitStop = {
  at: NOW + 60 * 60_000,
  auto: true,
  sessionId: 'stopped',
  name: 'Nora Lin',
  agent: 'claude'
}
const t: Translate = (_key, fallback, values = {}) =>
  fallback.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => String(values[name]))
const stopText = mobileUsageLimitStopText(stop, NOW, t, 'en')

type LimitBot = Parameters<typeof mobileBotRowLimitText>[2]

function limitText(bot: Partial<LimitBot>): string | null {
  return mobileBotRowLimitText(stop, null, { dot: null, chatSessionId: null, ...bot }, NOW, t, 'en')
}

describe('mobile bot row places', () => {
  it('says a side chat after its activity', () => {
    const place = { source: null, label: 'Nora Lin' }
    expect(
      mobileBotRowLineText({ kind: 'activity', place, text: 'Failed', at: null }, NOW, t)
    ).toBe('Failed · in Nora Lin')
  })

  it('says a side chat after its usage limit', () => {
    expect(limitText({})).toBe(`${stopText} · in Nora Lin`)
  })

  it('leads a thread usage limit with its place', () => {
    const link = { sessionId: 'stopped', source: 'slack', paneKey: 'chat:stopped' } as const
    expect(limitText({ links: [link] })).toBe(`Nora Lin · ${stopText}`)
  })

  it('leaves Home Chat unnamed', () => {
    expect(limitText({ chatSessionId: 'stopped' })).toBe(stopText)
  })
})
