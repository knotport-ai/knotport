// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { getDefaultSettings } from '../../../../../shared/knotport-profiles/constants'
import { PhoneRouteRow } from './PhoneRouteRow'

const initial = useAppStore.getState()

beforeEach(() => {
  vi.stubGlobal('api', {
    mobile: {
      getRelayStatus: async () => ({ status: 'offline' as const }),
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

it.each([
  ['auto', 'lucide-globe'],
  ['own-gateway', 'lucide-server'],
  ['knotport-cloud', 'lucide-cloud'],
  ['same-network', 'lucide-wifi']
] as const)('shows the %s route with its own icon', (routePolicy, iconClass) => {
  const { container } = render(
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
  )
  expect(container.querySelector('svg')?.classList.contains(iconClass)).toBe(true)
})
