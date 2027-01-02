import { describe, expect, it } from 'vitest'
import { BotItemSchema } from './bot-item-schema'
import { makeTestBotItem } from './bot-item.test-fixture'
import { botItemWaitOf } from './bot-item-wait-reason'

function dispatchLink(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    kind: 'dispatch',
    ref: 'ctx_1',
    latest: null,
    title: 'Investigate',
    state: 'working',
    host: null,
    startedAt: 1000,
    settledAt: null,
    report: null,
    pr: null,
    ...extra
  }
}

describe('BotItemSchema dispatch link agent', () => {
  it('parses absent, string, unknown, null, and salvages invalid non-string agent values', () => {
    const raw = {
      ...makeTestBotItem(1),
      links: [
        dispatchLink(),
        dispatchLink({ ref: 'ctx_2', agent: 'claude' }),
        dispatchLink({ ref: 'ctx_3', agent: 'future-agent' }),
        dispatchLink({ ref: 'ctx_4', agent: null }),
        dispatchLink({ ref: 'ctx_5', agent: 7 })
      ]
    }
    const parsed = BotItemSchema.parse(raw)
    expect(parsed.links).toHaveLength(5)
    expect(parsed.links.map((link) => (link.kind === 'dispatch' ? link.agent : null))).toEqual([
      undefined,
      'claude',
      'future-agent',
      undefined,
      undefined
    ])
  })
})

describe('BotItemSchema delivery ledger', () => {
  it('parses the ledger, drops a revision a newer host words differently, and reads hosts without it', () => {
    const accepted = {
      rev: 1,
      deliveryId: 'e4',
      deliveredAt: 1000,
      maturity: 'merged',
      outcome: 'accepted',
      decision: 'accept',
      decidedAt: 2000,
      decidedBy: { kind: 'owner', person: { accountId: 'acct_1', name: 'Sam' } }
    }
    const parsed = BotItemSchema.parse({
      ...makeTestBotItem(1),
      deliveries: [
        accepted,
        { rev: 2, deliveryId: 'e7', deliveredAt: 3000, outcome: 'future-outcome' },
        { rev: 3, deliveryId: 'e9', deliveredAt: 4000, outcome: 'pending', maturity: 'shipped' }
      ]
    })
    expect(parsed.deliveries).toEqual([
      accepted,
      { rev: 3, deliveryId: 'e9', deliveredAt: 4000, outcome: 'pending' }
    ])
    expect(BotItemSchema.parse(makeTestBotItem(1)).deliveries).toBeUndefined()
    expect(
      BotItemSchema.parse({ ...makeTestBotItem(1), deliveries: 'v1' }).deliveries
    ).toBeUndefined()
  })
})

describe('BotItemSchema wait kind', () => {
  it.each([
    ['event', 'event', 'event'],
    ['a-later-kind', undefined, 'other'],
    [7, undefined, 'other'],
    [undefined, undefined, 'other']
  ])('reads %s as %s and groups it under %s, keeping the wait', (sent, waitsOn, group) => {
    const wait = { text: 'The nightly build', at: 1, waitsOn: sent }
    const parsed = BotItemSchema.parse({ ...makeTestBotItem(1), status: 'waiting', wait })
    expect(parsed.wait).toEqual({ text: 'The nightly build', at: 1, waitsOn })
    expect(botItemWaitOf(parsed).group).toBe(group)
  })
})
