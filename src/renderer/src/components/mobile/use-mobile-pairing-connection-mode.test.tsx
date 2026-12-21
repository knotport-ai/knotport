// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { getDefaultSettings } from '../../../../shared/knotport-profiles/constants'
import { useGatewayManagesPairing } from './use-gateway-manages-pairing'
import { useMobilePairingConnectionMode } from './use-mobile-pairing-connection-mode'

const initial = useAppStore.getState()
const baseSettings = getDefaultSettings('/fixture-home')

afterEach(() => {
  vi.unstubAllGlobals()
  useAppStore.setState(initial, true)
})

describe('useGatewayManagesPairing and useMobilePairingConnectionMode', () => {
  it('keeps explicit local-only selectable even when Knotport Gateway or a custom gateway is configured', async () => {
    vi.stubGlobal('api', {
      mobile: {
        gatewayLink: async () => ({
          ok: true,
          link: null,
          publicAccess: false,
          publicRelayConfigured: false,
          offlineAlertsEnrolled: false,
          publicUrl: null,
          former: []
        }),
        getRelayStatus: async () => ({ status: 'standby' as const }),
        onRelayStatusChanged: () => () => {}
      }
    })

    useAppStore.setState({
      settings: {
        ...baseSettings,
        mobileGatewayServiceUrl: 'knotport',
        mobilePairingConnectionMode: 'automatic'
      },
      knotportProfileAuthStatus: {
        activeProfileId: 'local-default',
        state: 'connected',
        configured: true,
        persistence: 'memory-only'
      }
    })

    const managed = renderHook(() => useGatewayManagesPairing())
    expect(managed.result.current).toBe(false)

    const mode = renderHook(() => useMobilePairingConnectionMode())
    expect(mode.result.current[0]).toBe('automatic')

    act(() => {
      mode.result.current[1]('local-only')
    })
    expect(mode.result.current[0]).toBe('local-only')

    // A custom gateway also works when signed out of Knotport Cloud and respects explicit local-only.
    act(() => {
      useAppStore.setState({
        settings: {
          ...baseSettings,
          mobileGatewayServiceUrl: 'https://custom-gateway.example.com',
          mobilePairingConnectionMode: 'automatic'
        },
        knotportProfileAuthStatus: {
          activeProfileId: 'local-default',
          state: 'local',
          configured: true,
          persistence: 'none'
        }
      })
    })
    expect(mode.result.current[0]).toBe('automatic')

    act(() => {
      mode.result.current[1]('local-only')
    })
    expect(mode.result.current[0]).toBe('local-only')
  })
})
