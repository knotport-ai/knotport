// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { PhonePairedDevicesTab } from './PhonePairedDevicesTab'

beforeEach(() => {
  vi.stubGlobal('api', {
    mobile: {
      getRelayStatus: async () => ({ status: 'offline' as const }),
      onRelayStatusChanged: () => () => {}
    }
  })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it("turns Task access on in the app icon's accent and shows live transport pill + Connection route picker", async () => {
  const onRoutePolicyChange = vi.fn()
  render(
    <PhonePairedDevicesTab
      devices={[
        {
          deviceId: 'phone-1',
          name: 'Test iPhone',
          pairedAt: Date.now() - 60_000,
          lastSeenAt: Date.now() - 1_000,
          taskAccess: true,
          routePolicy: 'own-gateway',
          liveTransport: 'own-gateway'
        }
      ]}
      loaded
      revokingDeviceIds={[]}
      hasOwnGateway
      ownGatewayHost="home-gw.ts.net"
      onRevoke={() => {}}
      onTaskAccessChange={() => {}}
      onRoutePolicyChange={onRoutePolicyChange}
      footer={null}
    />
  )
  const taskAccess = screen.getByRole('switch', { name: 'Task access' })
  expect(taskAccess.getAttribute('data-state')).toBe('checked')
  // tone="accent": the on track is the theme accent fill, which follows the chosen icon.
  expect(taskAccess.className).toContain('data-[state=checked]:bg-theme-accent-fill')

  // Live transport pill renders without borders.
  const pill = document.querySelector('[data-phone-live-transport="own-gateway"]')
  expect(pill?.textContent).toBe('Own gateway')

  // Opening the per-phone Connection route menu offers the routes this computer has and calls onRoutePolicyChange.
  const trigger = screen.getByRole('button', { name: 'Connection route for Test iPhone' })
  await act(async () => {
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false })
  })
  const menu = await screen.findByRole('menu')
  const sameNetworkItem = menu.querySelector<HTMLElement>(
    '[data-phone-route-option="same-network"]'
  )!
  await act(async () => {
    fireEvent.click(sameNetworkItem)
  })
  expect(onRoutePolicyChange).toHaveBeenCalledWith('phone-1', 'same-network')
})
