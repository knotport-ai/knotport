// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useRef } from 'react'
import { PhonePairingPanel } from '@/components/status-bar/control-center/PhonePairingPanel'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import type {
  GatewayServiceAccountResult,
  GatewayServiceAvailability
} from '../../../../../shared/gateway/gateway-service-account'
import { getDefaultSettings } from '../../../../../shared/knotport-profiles/constants'
import { resetGatewayAccountForTests } from '../gateway-service-account-store'
import { resetGatewayAvailabilityForTests } from '../use-gateway-service-availability'
import { replacePairedMobileDevices, type PairedMobileDevice } from '../paired-mobile-devices'
import {
  getPhonePairingPopoverState,
  openPhonePairingPopover,
  setPhonePairingPopoverOpen
} from './phone-pairing-popover-store'

const initial = useAppStore.getState()
const DAY_MS = 24 * 60 * 60_000
// Synthetic: a documentation-range address (RFC 5737) and a made-up phone.
const SYNTHETIC_ADDRESS = '192.0.2.10'
const phone: PairedMobileDevice = {
  deviceId: 'phone-1',
  name: 'Test iPhone',
  pairedAt: Date.now() - 2 * DAY_MS,
  lastSeenAt: Date.now() - 1_000,
  taskAccess: false,
  routePolicy: 'auto',
  liveTransport: 'lan'
}

const mobile = {
  canPair: true,
  getPairingQR: vi.fn(async () => ({
    available: true as const,
    qrDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
    qrSize: 180,
    pairingUrl: 'knotport://pair#synthetic-offer',
    lanCode: 'ABCD-1234',
    expiresAt: Date.now() + 10 * 60_000
  })),
  listNetworkInterfaces: vi.fn(async () => ({
    interfaces: [{ name: 'en0', address: SYNTHETIC_ADDRESS }]
  })),
  gatewayLink: vi.fn(
    async (): Promise<{
      ok: true
      link: {
        relayGatewayId: string
        relayLabel: string
        url: string
        connected: boolean
        phones: number
        open: boolean
      } | null
      publicAccess: boolean
      publicRelayConfigured: boolean
      offlineAlertsEnrolled: boolean
      publicUrl: string | null
      former: never[]
    }> => ({
      ok: true as const,
      link: null,
      publicAccess: false,
      publicRelayConfigured: false,
      offlineAlertsEnrolled: false,
      publicUrl: null,
      former: []
    })
  ),
  listDevices: vi.fn(async () => ({ devices: [phone] })),
  revokeDevice: vi.fn(async () => ({ revoked: true })),
  setTaskAccess: vi.fn(async () => ({ saved: true })),
  setRoutePolicy: vi.fn(async () => ({ saved: true })),
  gatewayServiceAvailability: vi.fn(
    async (): Promise<GatewayServiceAvailability> => 'not-available'
  ),
  gatewayServiceAccount: vi.fn(async (): Promise<GatewayServiceAccountResult> => ({
    ok: false,
    reason: 'not-available'
  })),
  getRelayStatus: vi.fn(async () => ({ status: 'offline' as const })),
  onRelayStatusChanged: () => () => {},
  onDevicesChanged: () => () => {},
  getWindowsFirewallStatus: vi.fn(async () => ({ supported: false }))
}

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
  )
  vi.stubGlobal('api', {
    mobile,
    ui: { writeClipboardText: vi.fn(async () => {}) },
    runtime: { getStatus: vi.fn(async () => ({ ok: false })) }
  })
  setPhonePairingPopoverOpen(false)
  replacePairedMobileDevices([])
  useAppStore.setState({
    settings: {
      ...getDefaultSettings('/fixture-home'),
      machineName: 'preview-mac',
      showMobileButton: true
    },
    activeView: 'terminal'
  })
})

afterEach(() => {
  cleanup()
  resetGatewayAccountForTests()
  resetGatewayAvailabilityForTests()
  act(() => setPhonePairingPopoverOpen(false))
  useAppStore.setState(initial, true)
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

function PhoneOpener(): React.JSX.Element {
  const ref = useRef<HTMLButtonElement>(null)
  return (
    <>
      <button ref={ref} type="button" onClick={() => setPhonePairingPopoverOpen(true)}>
        Pair phone
      </button>
      <PhonePairingPanel anchorRef={ref} />
    </>
  )
}

function renderButton(): HTMLElement {
  render(
    <TooltipProvider>
      <div role="toolbar">
        <PhoneOpener />
      </div>
    </TooltipProvider>
  )
  return screen.getByRole('button', { name: 'Pair phone' })
}

function popover(): HTMLElement {
  const element = document.querySelector<HTMLElement>('[data-phone-pairing-popover]')
  if (!element) {
    throw new Error('Phone pairing popover is not open')
  }
  return element
}

// Edge strokes the borderless ratchet forbids; focus rings and forced-colors outlines stay allowed.
const OUTER_EDGE = /^(?:border|ring|outline)(?:-\d+|-\[[^\]]+\])?$/
function edgeUtilities(element: HTMLElement): string[] {
  return element.className
    .split(/\s+/)
    .filter((token) => !/(?:^|:)(?:focus|focus-visible|focus-within|forced-colors):/.test(token))
    .map((token) => token.replace(/^.*:/, ''))
    .filter((utility) => OUTER_EDGE.test(utility))
}

it('opens a 380px borderless popover with the live pairing code, and Escape closes only it', async () => {
  const button = renderButton()
  await act(async () => {
    fireEvent.click(button)
  })
  const surface = popover()
  expect(surface.getAttribute('data-side') ?? 'right').toBe('right')
  expect(surface.classList.contains('w-[380px]')).toBe(true)
  expect(surface.classList.contains('status-popover')).toBe(true)
  expect(edgeUtilities(surface)).toEqual([])
  expect(within(surface).getByRole('heading', { name: 'Pair phone' })).toBeTruthy()
  // The pretzel-knot mark, never a generic sparkle or the old wordmark.
  expect(surface.querySelector('[data-knotport-knot-mark]')).not.toBeNull()

  expect(await within(surface).findByRole('img', { name: 'Pairing QR' })).toBeTruthy()
  expect(mobile.getPairingQR).toHaveBeenCalledWith(
    expect.objectContaining({ lanCode: true, address: SYNTHETIC_ADDRESS })
  )
  expect(surface.querySelector('[data-mobile-lan-pairing-code]')?.textContent).toBe('ABCD-1234')
  expect(within(surface).getByText('Scan with Knotport Mobile')).toBeTruthy()
  expect(
    within(surface).getByRole('combobox', { name: 'Network address to advertise' })
  ).toBeTruthy()
  expect(within(surface).getByLabelText('Machine name')).toBeTruthy()
  expect(await within(surface).findByText('Works on the same network')).toBeTruthy()
  expect(await within(surface).findByText('1 paired')).toBeTruthy()

  await act(async () => {
    fireEvent.keyDown(surface, { key: 'Escape' })
  })
  expect(getPhonePairingPopoverState().open).toBe(false)
  expect(useAppStore.getState().activeView).toBe('terminal')
})

it('switches to Paired with the real Switch for Task access, and back to pair another', async () => {
  const button = renderButton()
  await act(async () => {
    fireEvent.click(button)
  })
  const pairedTab = await within(popover()).findByRole('tab', { name: 'Paired (1)' })
  await act(async () => {
    fireEvent.mouseDown(pairedTab, { button: 0 })
  })
  expect(getPhonePairingPopoverState().tab).toBe('paired')
  const surface = popover()
  expect(within(surface).getByText('Test iPhone')).toBeTruthy()
  expect(within(surface).getByText(/Active now/)).toBeTruthy()
  expect(surface.querySelector('input[type="checkbox"]')).toBeNull()
  const taskAccess = within(surface).getByRole('switch', { name: 'Task access' })
  expect(taskAccess.getAttribute('data-slot')).toBe('switch')
  expect(taskAccess.getAttribute('aria-checked')).toBe('false')
  await act(async () => {
    fireEvent.click(taskAccess)
  })
  expect(mobile.setTaskAccess).toHaveBeenCalledWith({ deviceId: 'phone-1', enabled: true })

  // Revoking deletes the phone's credential, so it asks first and a "no" changes nothing.
  const confirm = vi.fn(() => false)
  vi.stubGlobal('confirm', confirm)
  await act(async () => {
    fireEvent.click(within(surface).getByRole('button', { name: 'Revoke Test iPhone' }))
  })
  expect(confirm).toHaveBeenCalledWith(
    'Revoke Test iPhone? It is disconnected at once and has to pair again to reconnect.'
  )
  expect(mobile.revokeDevice).not.toHaveBeenCalled()

  confirm.mockReturnValue(true)
  await act(async () => {
    fireEvent.click(within(surface).getByRole('button', { name: 'Revoke Test iPhone' }))
  })
  await waitFor(() => expect(mobile.revokeDevice).toHaveBeenCalledWith({ deviceId: 'phone-1' }))

  await act(async () => {
    fireEvent.click(within(popover()).getByRole('button', { name: 'Pair another device' }))
  })
  expect(getPhonePairingPopoverState().tab).toBe('pair')
})

it('lands on the tab an entry point asks for, even when already open', async () => {
  renderButton()
  await act(async () => {
    openPhonePairingPopover('paired')
  })
  expect(
    await within(popover()).findByRole('tab', { name: 'Paired (1)', selected: true })
  ).toBeTruthy()
  await act(async () => {
    openPhonePairingPopover('pair')
  })
  expect(within(popover()).getByRole('tab', { name: 'Pair device', selected: true })).toBeTruthy()
})

it('shows the install QR behind Get the app and returns to the code', async () => {
  const button = renderButton()
  await act(async () => {
    fireEvent.click(button)
  })
  const getApp = await within(popover()).findByRole('button', { name: 'Get the app' })
  await act(async () => {
    fireEvent.click(getApp)
  })
  expect(popover().querySelector('[data-phone-install-view]')).not.toBeNull()
  expect(within(popover()).getByText('Get Knotport Mobile')).toBeTruthy()
  await act(async () => {
    fireEvent.click(within(popover()).getByRole('button', { name: 'Back' }))
  })
  expect(popover().querySelector('[data-phone-install-view]')).toBeNull()
  expect(within(popover()).getByText('Scan with Knotport Mobile')).toBeTruthy()
})

async function routeOptions(surface: HTMLElement): Promise<(string | null)[]> {
  const trigger = await within(surface).findByRole('button', { name: /Connection route:/i })
  await act(async () => {
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false })
  })
  const menu = await screen.findByRole('menu')
  return Array.from(menu.querySelectorAll('[data-phone-route-option]')).map((el) =>
    el.getAttribute('data-phone-route-option')
  )
}

it('offers only the same network while Knotport Gateway has not opened, keeping the saved route', async () => {
  useAppStore.setState((state) => ({
    settings: {
      ...state.settings!,
      mobileGatewayServiceUrl: 'knotport',
      mobilePairingRoutePolicy: 'knotport-cloud'
    },
    knotportProfileAuthStatus: {
      activeProfileId: 'test',
      configured: true,
      state: 'connected',
      persistence: 'none'
    }
  }))
  const button = renderButton()
  await act(async () => {
    fireEvent.click(button)
  })
  const surface = popover()
  expect(await within(surface).findByText('Knotport Gateway isn’t available yet')).toBeTruthy()
  expect(within(surface).getByText('Works on the same network')).toBeTruthy()
  expect(await routeOptions(surface)).toEqual(['same-network'])
  expect(useAppStore.getState().settings?.mobilePairingRoutePolicy).toBe('knotport-cloud')
  expect(document.querySelector('[data-phone-route-manage-gateways]')?.textContent).toContain(
    'Manage gateways'
  )
})

it('shows only 2 progressive route choices for everyday users (no own gateway) and 4 when an own gateway is linked', async () => {
  mobile.gatewayServiceAvailability.mockResolvedValue('available')
  const button = renderButton()
  await act(async () => {
    fireEvent.click(button)
  })
  const surface = popover()
  const trigger = await within(surface).findByRole('button', { name: /Connection route:/i })
  await act(async () => {
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false })
  })
  const menu = await screen.findByRole('menu')
  const options = Array.from(menu.querySelectorAll('[data-phone-route-option]')).map((el) =>
    el.getAttribute('data-phone-route-option')
  )
  expect(options).toEqual(['auto', 'same-network'])
  expect(menu.querySelector('[data-phone-route-manage-gateways]')?.textContent).toContain(
    'Add a gateway…'
  )

  // Now simulate a linked Own Cloud Gateway and reopen the popover.
  cleanup()
  act(() => setPhonePairingPopoverOpen(false))
  mobile.gatewayLink.mockResolvedValue({
    ok: true as const,
    link: {
      relayGatewayId: 'gw-1',
      relayLabel: 'home-gw.ts.net',
      url: 'wss://home-gw.ts.net',
      connected: true,
      phones: 1,
      open: false
    },
    publicAccess: false,
    publicRelayConfigured: false,
    offlineAlertsEnrolled: false,
    publicUrl: null,
    former: []
  })
  const button2 = renderButton()
  await act(async () => {
    fireEvent.click(button2)
  })
  const surface2 = popover()
  await waitFor(() =>
    expect(surface2.querySelector('[data-phone-pairing-route]')?.textContent).toContain(
      'home-gw.ts.net'
    )
  )
  const trigger2 = within(surface2).getByRole('button', { name: /Connection route:/i })
  await act(async () => {
    fireEvent.pointerDown(trigger2, { button: 0, ctrlKey: false })
  })
  const menu2 = await screen.findByRole('menu')
  const options2 = Array.from(menu2.querySelectorAll('[data-phone-route-option]')).map((el) =>
    el.getAttribute('data-phone-route-option')
  )
  expect(options2).toEqual(['auto', 'own-gateway', 'knotport-cloud', 'same-network'])
  expect(menu2.querySelector('[data-phone-route-manage-gateways]')?.textContent).toContain(
    'Manage gateways'
  )

  // Selecting Own gateway updates settings and mints with routePolicy: 'own-gateway'.
  const ownGwOption = menu2.querySelector<HTMLElement>('[data-phone-route-option="own-gateway"]')!
  await act(async () => {
    fireEvent.click(ownGwOption)
  })
  await waitFor(() =>
    expect(mobile.getPairingQR).toHaveBeenCalledWith(
      expect.objectContaining({ routePolicy: 'own-gateway' })
    )
  )
})
