// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import type {
  GatewayServiceAccount,
  GatewayServiceAccountResult,
  GatewayServicePlan
} from '../../../../shared/gateway/gateway-service-account'
import { getDefaultSettings } from '../../../../shared/knotport-profiles/constants'
import { nextUsageReset } from './gateway-service-format'
import { resetGatewayAccountForTests } from './gateway-service-account-store'
import { GatewayServiceNotice } from './GatewayServiceNotice'
import type { GatewayService } from './use-gateway-service'
import { gatewayServiceHealthKind } from './use-gateway-service-health'
import { managedRouteState } from './use-managed-route'

const plan: GatewayServicePlan = {
  id: 'free',
  name: 'Free',
  monthlyBytes: 1024,
  rateBytesPerSec: 1024,
  maxComputers: 2,
  maxPhonesPerComputer: 4,
  maxFileBytes: 1024,
  paid: false,
  priceLabel: '',
  listed: true
}
const official: GatewayService = {
  host: 'relay.example.com',
  official: true,
  blocked: false,
  needsSignIn: false,
  usable: true
}
const answered = (changes: Partial<GatewayServiceAccount>): GatewayServiceAccountResult => ({
  ok: true,
  account: {
    plan,
    plans: [plan],
    upgradeUrl: null,
    quotaState: 'ok',
    monthUsedBytes: 0,
    computers: 1,
    degraded: false,
    suspended: false,
    moreRequest: null,
    canRequestMore: false,
    planExpiresAt: null,
    computerLimitReached: false,
    ...changes
  }
})

describe('gateway service state', () => {
  it.each([
    [
      'a refusal explains a dropped connection',
      'offline',
      { ok: false, reason: 'not-available' },
      'not-available'
    ],
    [
      'a plan read that failed says nothing against a live connection',
      'registered',
      { ok: false, reason: 'unreachable' },
      'connected'
    ],
    [
      'the computer limit explains a refused connection',
      'offline',
      answered({ computerLimitReached: true }),
      'computer-limit'
    ],
    [
      'a connected computer is not held up by the limit',
      'registered',
      answered({ computerLimitReached: true }),
      'connected'
    ],
    ['a dropped connection is being restored', 'offline', answered({}), 'connecting'],
    ['nothing is known before the first answer', 'offline', null, 'checking']
  ] as const)('%s', (_name, relay, result, kind) => {
    expect(gatewayServiceHealthKind(official, relay, result)).toBe(kind)
  })

  it.each([
    ['not-available', 'offline', 'available', 'none'],
    ['connected', 'registered', null, 'on'],
    ['off', 'offline', 'available', 'available'],
    ['off', 'offline', 'unknown', 'none'],
    ['off', 'offline', null, 'none']
  ] as const)('%s with relay %s and availability %s is %s', (kind, relay, available, route) => {
    expect(managedRouteState(kind, relay, available)).toBe(route)
  })

  it('starts the month over on the first in UTC, across the year', () => {
    expect(nextUsageReset(Date.UTC(2026, 11, 21))).toBe(Date.UTC(2027, 0, 1))
  })
})

describe('the note under a code without the service', () => {
  const initial = useAppStore.getState()
  const show = (code: string, answer: GatewayServiceAccountResult): void => {
    vi.stubGlobal('api', {
      mobile: {
        gatewayServiceAccount: async () => answer,
        getRelayStatus: async () => ({ status: 'offline' as const }),
        onRelayStatusChanged: () => () => {}
      }
    })
    render(
      <GatewayServiceNotice
        failure={{ code, stage: 'create_pairing_relay', message: '' }}
        busy={false}
        onRetry={() => {}}
      />
    )
  }
  beforeEach(() => {
    useAppStore.setState({
      settings: { ...getDefaultSettings('/fixture-home'), mobileGatewayServiceUrl: 'knotport' },
      knotportProfileAuthStatus: {
        activeProfileId: 'test',
        configured: true,
        state: 'connected',
        persistence: 'none'
      }
    })
  })
  afterEach(() => {
    cleanup()
    resetGatewayAccountForTests()
    vi.unstubAllGlobals()
    useAppStore.setState(initial, true)
  })

  it('tells the computer limit from a busy gateway', () => {
    show('relay_host_limit', answered({}))
    expect(screen.getByText(/computer limit is reached/)).toBeDefined()
    cleanup()
    show('relay_rate_limited', answered({}))
    expect(screen.getByText(/gateway is busy/)).toBeDefined()
  })

  it('offers no retry before the gateway has opened', async () => {
    show('relay_connect_failed', { ok: false, reason: 'not-available' })
    expect(await screen.findByText(/isn’t available yet/)).toBeDefined()
    expect(screen.queryByRole('button')).toBeNull()
  })
})
