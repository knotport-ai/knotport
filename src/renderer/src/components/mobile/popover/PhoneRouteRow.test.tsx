// @vitest-environment happy-dom
import { cleanup, render, waitFor } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { getDefaultSettings } from '../../../../../shared/knotport-profiles/constants'
import type { MobileRelayStatus } from '../../../../../shared/remote-runtime/relay/mobile-relay-status'
import { PhoneRouteRow } from './PhoneRouteRow'

const initial = useAppStore.getState()
let relay: MobileRelayStatus

beforeEach(() => {
  relay = 'registered'
  vi.stubGlobal('api', {
    mobile: {
      getRelayStatus: async () => ({ status: relay }),
      onRelayStatusChanged: () => () => {}
    }
  })
  useAppStore.setState({ settings: getDefaultSettings('/fixture-home') })
})

afterEach(() => {
  cleanup()
  useAppStore.setState(initial, true)
  vi.unstubAllGlobals()
})

function renderRow(routePolicy: ComponentProps<typeof PhoneRouteRow>['routePolicy']): HTMLElement {
  return render(
    <PhoneRouteRow
      routePolicy={routePolicy}
      onRoutePolicyChange={() => {}}
      onRouteChanged={() => {}}
      gatewayState={{
        status: undefined,
        networks: undefined,
        busy: false,
        onBusyChange: () => {},
        onStatus: () => {}
      }}
    />
  ).container
}

const shows = (container: HTMLElement, iconClass: string): boolean =>
  container.querySelector('svg')?.classList.contains(iconClass) === true

it.each([
  ['auto', 'lucide-globe'],
  ['own-gateway', 'lucide-server'],
  ['knotport-cloud', 'lucide-cloud'],
  ['same-network', 'lucide-wifi']
] as const)('shows the %s route with its own icon', async (routePolicy, iconClass) => {
  const container = renderRow(routePolicy)
  await waitFor(() => expect(shows(container, iconClass)).toBe(true))
})

it('shows the same-network icon when no gateway can carry the chosen route', async () => {
  relay = 'offline'
  const container = renderRow('knotport-cloud')
  await waitFor(() => expect(shows(container, 'lucide-wifi')).toBe(true))
})
