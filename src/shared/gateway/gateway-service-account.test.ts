import { describe, expect, it } from 'vitest'
import { parseGatewayServiceAccount } from './gateway-service-account'

// The gateway's own answer, as it is sent.
const answer = {
  v: 1,
  plan: {
    id: 'free',
    name: 'Free',
    monthlyBytes: 2147483648,
    rateBytesPerSec: 524288,
    burstBytes: 4194304,
    maxHosts: 2,
    maxPhonesPerHost: 4,
    maxFileBytes: 5242880,
    paid: false,
    priceLabel: ''
  },
  plans: [
    { id: 'free', name: 'Free', monthlyBytes: 2147483648, maxHosts: 2, maxFileBytes: 5242880 },
    {
      id: 'pro',
      name: 'Pro',
      monthlyBytes: 107374182400,
      maxHosts: 10,
      maxFileBytes: 52428800,
      paid: true,
      priceLabel: '$10 / month'
    },
    { name: 'no id' }
  ],
  upgradeUrl: 'https://example.com/upgrade',
  quotaState: 'soft',
  monthUsedBytes: 1800000000,
  computers: 1,
  degraded: false,
  suspended: false
}

describe('parseGatewayServiceAccount', () => {
  it('reads the plan, its limits, what is used and the plans on offer', () => {
    const account = parseGatewayServiceAccount(answer)
    expect(account?.plan).toMatchObject({
      id: 'free',
      monthlyBytes: 2147483648,
      maxComputers: 2,
      maxPhonesPerComputer: 4,
      maxFileBytes: 5242880
    })
    expect(account?.plans.map((plan) => [plan.id, plan.maxComputers, plan.priceLabel])).toEqual([
      ['free', 2, ''],
      ['pro', 10, '$10 / month']
    ])
    expect(account).toMatchObject({ quotaState: 'soft', monthUsedBytes: 1800000000, computers: 1 })
    expect(account?.upgradeUrl).toBe('https://example.com/upgrade')
  })

  it('opens no link that is not https, and refuses an answer without a plan', () => {
    expect(
      parseGatewayServiceAccount({ ...answer, upgradeUrl: 'javascript:alert(1)' })?.upgradeUrl
    ).toBeNull()
    expect(
      parseGatewayServiceAccount({ ...answer, upgradeUrl: 'http://example.com' })?.upgradeUrl
    ).toBeNull()
    expect(parseGatewayServiceAccount({ ...answer, plan: null })).toBeNull()
    expect(parseGatewayServiceAccount('nothing')).toBeNull()
  })
})
