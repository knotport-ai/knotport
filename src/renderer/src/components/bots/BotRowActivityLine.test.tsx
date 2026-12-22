// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import {
  botRowLimit,
  usageLimitStopText,
  type NamedUsageLimitStop
} from '../../../../shared/bots/bot-usage-limit-stop'
import type { BotRowPlace } from './bot-row-activity-line'
import { BotHoverLatestLine, BotRowLineText } from './BotRowActivityLine'

afterEach(cleanup)

const SIDE_CHAT: BotRowPlace = { source: null, label: 'Nora Lin' }
const THREAD: BotRowPlace = { source: 'slack', label: '#releases' }

const stop: NamedUsageLimitStop = {
  at: 1_765_300_000_000,
  auto: true,
  sessionId: 'stopped',
  name: 'Nora Lin',
  agent: 'claude'
}
const t = (_key: string, fallback: string, values: Record<string, unknown> = {}): string =>
  fallback.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => String(values[name]))
const stopText = usageLimitStopText(t, stop)

function renderActivity(place: BotRowPlace): HTMLElement {
  return render(
    <BotRowLineText line={{ kind: 'activity', place, text: 'Failed', at: 100 }} now={200} />
  ).container
}

function renderLimit(place: BotRowPlace | null): HTMLElement {
  return render(<BotRowLineText line={null} limit={{ place, stop }} now={200} />).container
}

describe('BotRowLineText places', () => {
  it('says a side chat after its activity', () => {
    const container = renderActivity(SIDE_CHAT)
    expect(container.textContent).toBe('Failed · in Nora Lin')
    expect(container.firstChild?.nodeType).toBe(Node.TEXT_NODE)
    expect(container.querySelector('span')?.textContent).toBe('Nora Lin')
    expect(container.querySelector('svg')).toBeNull()
  })

  it('leads a thread activity with its marked place', () => {
    const container = renderActivity(THREAD)
    expect(container.textContent).toBe('#releases · Failed')
    expect(container.firstElementChild?.querySelector('svg')).not.toBeNull()
  })

  it('says a side chat after its usage limit', () => {
    const container = renderLimit(SIDE_CHAT)
    expect(container.textContent).toBe(`${stopText} · in Nora Lin`)
    expect(container.firstChild?.nodeType).toBe(Node.TEXT_NODE)
  })

  it('leads a thread usage limit with its marked place', () => {
    const container = renderLimit(THREAD)
    expect(container.textContent).toBe(`#releases · ${stopText}`)
    expect(container.firstElementChild?.querySelector('svg')).not.toBeNull()
  })

  it('says a usage limit alone when nothing names its place', () => {
    expect(renderLimit(null).textContent).toBe(stopText)
  })

  it('says a side chat after its activity in the hover card', () => {
    const { container } = render(
      <BotHoverLatestLine
        line={{ kind: 'activity', place: SIDE_CHAT, text: 'Failed', at: null }}
        now={200}
      />
    )
    expect(container.textContent).toBe('Failed · in Nora Lin')
  })
})

describe('botRowLimit places', () => {
  const placeOf = (
    chatSessionId: string | null,
    links: Parameters<typeof botRowLimit>[4],
    name: string | null = stop.name
  ): BotRowPlace | null | undefined =>
    botRowLimit({ ...stop, name }, null, false, chatSessionId, links, t)?.place

  it('takes the service from the thread that stopped', () => {
    expect(placeOf(null, [{ sessionId: 'stopped', source: 'slack' }])).toEqual({
      source: 'slack',
      label: 'Nora Lin'
    })
  })

  it('has no service for a chat outside its threads, or Home Chat', () => {
    expect(placeOf(null, [{ sessionId: 'other', source: 'slack' }])).toEqual(SIDE_CHAT)
    expect(placeOf('stopped', [])).toEqual({ source: null, label: 'Home Chat' })
    expect(placeOf(null, [], null)).toBeNull()
  })
})
