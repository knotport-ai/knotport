import { afterEach, describe, expect, it, vi } from 'vitest'
import type { GatewayRouteReport } from '../../../shared/gateway/gateway-account-v1'
import type { KnotportCloudSession } from '../../knotport-profiles/cloud-session/profile-cloud-session-store'
import { GatewayAccountError } from './gateway-account-client'
import { GatewayRoutePublisher } from './gateway-route-publisher'

const ROUTE = { gatewayId: '00000000-0000-4000-8000-000000000001', label: 'Cloud', connected: true }
const BASE: Omit<GatewayRouteReport, 'route'> = {
  hostId: '00000000-0000-4000-8000-000000000002',
  hostLabel: 'Office Mac'
}

function makeSession(userId: string): KnotportCloudSession {
  return {
    accessToken: 'token',
    refreshToken: 'refresh',
    expiresAt: Date.now() + 60_000,
    capabilities: { flags: {}, refreshedAt: Date.now() },
    identity: { userId, cloudProfileId: `profile-${userId}` }
  }
}

describe('GatewayRoutePublisher', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('skips startup PUT when no cloud route is configured, then clears once after a route is removed', async () => {
    vi.useFakeTimers()
    let route: GatewayRouteReport['route'] = null
    const reportRoute = vi.fn(async () => {})
    const callWithAccount = vi.fn(async (op) => ({
      status: 'ok' as const,
      value: await op('token', 'https://account.example.test', makeSession('acct-1'))
    }))
    const publisher = new GatewayRoutePublisher(
      '/unused',
      async () => ({ ...BASE, route }),
      {
        readAccount: () => 'acct-1',
        callWithAccount,
        reportRoute,
        debounceMs: 10,
        heartbeatMs: 1_000
      }
    )

    publisher.start()
    await vi.advanceTimersByTimeAsync(2_500)
    expect(callWithAccount).not.toHaveBeenCalled()
    expect(reportRoute).not.toHaveBeenCalled()

    route = ROUTE
    publisher.changed()
    await vi.advanceTimersByTimeAsync(20)
    expect(reportRoute).toHaveBeenCalledTimes(1)
    expect(reportRoute).toHaveBeenLastCalledWith(
      'https://account.example.test',
      'token',
      { ...BASE, route: ROUTE },
      expect.any(AbortSignal)
    )

    route = null
    publisher.changed()
    await vi.advanceTimersByTimeAsync(20)
    expect(reportRoute).toHaveBeenCalledTimes(2)
    expect(reportRoute).toHaveBeenLastCalledWith(
      'https://account.example.test',
      'token',
      { ...BASE, route: null },
      expect.any(AbortSignal)
    )

    await vi.advanceTimersByTimeAsync(3_000)
    expect(reportRoute).toHaveBeenCalledTimes(2)
    publisher.close()
  })

  it.each([404, 405, 501])(
    'stops polling for the same account after an unsupported %d response',
    async (status) => {
      vi.useFakeTimers()
      let account = 'acct-1'
      const reportRoute = vi.fn<() => Promise<void>>(async () => {
        throw new GatewayAccountError(status)
      })
      const callWithAccount = vi.fn(async (op) => ({
        status: 'ok' as const,
        value: await op('token', 'https://account.example.test', makeSession(account))
      }))
      const publisher = new GatewayRoutePublisher(
        '/unused',
        async () => ({ ...BASE, route: ROUTE }),
        {
          readAccount: () => account,
          callWithAccount,
          reportRoute,
          debounceMs: 10,
          heartbeatMs: 1_000
        }
      )

      publisher.start()
      await vi.advanceTimersByTimeAsync(20)
      expect(callWithAccount).toHaveBeenCalledTimes(1)
      expect(reportRoute).toHaveBeenCalledTimes(1)

      // Subsequent heartbeats for the same account do not even touch session refresh.
      await vi.advanceTimersByTimeAsync(3_500)
      expect(callWithAccount).toHaveBeenCalledTimes(1)
      expect(reportRoute).toHaveBeenCalledTimes(1)

      // Switching accounts resets the latch.
      account = 'acct-2'
      reportRoute.mockResolvedValueOnce(undefined)
      publisher.changed()
      await vi.advanceTimersByTimeAsync(20)
      expect(callWithAccount).toHaveBeenCalledTimes(2)
      expect(reportRoute).toHaveBeenCalledTimes(2)
      publisher.close()
    }
  )

  it('retries on transient server errors', async () => {
    vi.useFakeTimers()
    const reportRoute = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new GatewayAccountError(503))
      .mockResolvedValue(undefined)
    const callWithAccount = vi.fn(async (op) => ({
      status: 'ok' as const,
      value: await op('token', 'https://account.example.test', makeSession('acct-1'))
    }))
    const publisher = new GatewayRoutePublisher(
      '/unused',
      async () => ({ ...BASE, route: ROUTE }),
      {
        readAccount: () => 'acct-1',
        callWithAccount,
        reportRoute,
        debounceMs: 10,
        heartbeatMs: 1_000
      }
    )

    publisher.start()
    await vi.advanceTimersByTimeAsync(20)
    expect(reportRoute).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(1_050)
    expect(reportRoute).toHaveBeenCalledTimes(2)
    publisher.close()
  })
})
