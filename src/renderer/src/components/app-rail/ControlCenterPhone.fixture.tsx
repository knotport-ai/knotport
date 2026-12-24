import React from 'react'
import { defineFixture } from '../../component-fixtures/component-fixture'
import type { KnotportProfileAuthStatus } from '../../../../shared/knotport-profiles/knotport-profiles'
import { useAppStore } from '@/store'
import {
  replacePairedMobileDevices,
  type PairedMobileDevice
} from '@/components/mobile/paired-mobile-devices'
import {
  openPhonePairingPopover,
  setPhonePairingPopoverOpen,
  type PhonePairingPopoverTab
} from '@/components/mobile/popover/phone-pairing-popover-store'
import { StatusBar } from '@/components/status-bar/StatusBar'
import { AppRail } from './AppRail'

const RAIL_HEIGHT_PX = 560
const DAY_MS = 24 * 60 * 60_000
// RFC 5737 documentation address so no local network IP appears in fixtures.
const FIXTURE_LAN_ADDRESS = '192.0.2.42'

// Deterministic 21x21 QR-like SVG matrix (finder squares + timing + data modules) for crisp 2x rendering.
function buildFixtureQrDataUrl(): string {
  const size = 21
  const finder = (ox: number, oy: number, x: number, y: number): boolean | null => {
    const dx = x - ox
    const dy = y - oy
    if (dx < 0 || dy < 0 || dx > 6 || dy > 6) {
      return null
    }
    const edge = dx === 0 || dy === 0 || dx === 6 || dy === 6
    const center = dx >= 2 && dx <= 4 && dy >= 2 && dy <= 4
    return edge || center
  }
  const rects: string[] = []
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const f = finder(0, 0, x, y) ?? finder(14, 0, x, y) ?? finder(0, 14, x, y)
      const inQuietBorder =
        (x === 7 && y <= 7) ||
        (y === 7 && x <= 7) ||
        (x === 13 && y <= 7) ||
        (y === 7 && x >= 13) ||
        (x === 7 && y >= 13) ||
        (y === 13 && x <= 7)
      const timing = (x === 6 && y >= 8 && y <= 12) || (y === 6 && x >= 8 && x <= 12)
      const dark =
        f !== null
          ? f
          : inQuietBorder
            ? false
            : timing
              ? (x + y) % 2 === 0
              : (x * 7 + y * 13 + x * y) % 11 < 5
      if (dark) {
        rects.push(`<rect x="${x}" y="${y}" width="1" height="1"/>`)
      }
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="#fff"/><g fill="#111">${rects.join('')}</g></svg>`
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`
}

const FIXTURE_QR_DATA_URL = buildFixtureQrDataUrl()

const FIXTURE_DEVICES: PairedMobileDevice[] = [
  {
    deviceId: 'fixture-iphone-1',
    name: 'iPhone 16 Pro',
    pairedAt: Date.now() - 2 * DAY_MS,
    lastSeenAt: Date.now() - 15_000,
    taskAccess: true
  },
  {
    deviceId: 'fixture-iphone-2',
    name: 'Work iPhone',
    pairedAt: Date.now() - 9 * DAY_MS,
    lastSeenAt: Date.now() - DAY_MS,
    taskAccess: false
  }
]

const SIGNED_IN_AUTH: KnotportProfileAuthStatus = {
  activeProfileId: 'fixture',
  configured: true,
  state: 'connected',
  persistence: 'encrypted',
  cloud: {
    cloudProfileId: 'c1',
    userId: 'u1',
    email: 'alex@example.com',
    displayName: 'Alex Chen',
    linkedAt: 1
  }
}

const SIGNED_IN_STORE = {
  knotportProfileAuthStatus: SIGNED_IN_AUTH
}

function setupPhoneRailFixture(deviceCount = FIXTURE_DEVICES.length): void {
  let devices = Array.from({ length: deviceCount }, (_, index) => {
    return (
      FIXTURE_DEVICES[index] ?? {
        deviceId: `fixture-iphone-${index + 1}`,
        name: `Test iPhone ${index + 1}`,
        pairedAt: Date.now() - 2 * DAY_MS,
        lastSeenAt: Date.now() - DAY_MS,
        taskAccess: false
      }
    )
  })
  let pairingOffer = 0
  setPhonePairingPopoverOpen(false)
  replacePairedMobileDevices(devices)
  useAppStore.setState((state) => ({
    activeView: 'terminal',
    statusBarVisible: true,
    knotportProfileAuthStatus: SIGNED_IN_AUTH,
    fetchKnotportProfileAuthStatus: async () => SIGNED_IN_AUTH,
    ...(state.settings
      ? {
          settings: {
            ...state.settings,
            machineName: 'MacBook Pro',
            showMobileButton: true,
            mobilePairingConnectionMode: 'local-only',
            experimentalActivityCenter: false,
            workspaceBoardAvailable: false
          }
        }
      : {})
  }))
  window.api.mobile = {
    ...window.api.mobile,
    canPair: true,
    listNetworkInterfaces: async () => ({
      interfaces: [{ name: 'en0', address: FIXTURE_LAN_ADDRESS, hasDefaultRoute: true }]
    }),
    getPairingQR: async () => ({
      available: true,
      qrDataUrl: FIXTURE_QR_DATA_URL,
      qrSize: 180,
      pairingUrl: `knotport://pair#fixture-demo-offer-${++pairingOffer}`,
      endpoint: `ws://${FIXTURE_LAN_ADDRESS}:7768`,
      deviceId: 'fixture-pending-phone',
      connectionMode: 'local-only',
      expiresAt: Date.now() + 10 * 60_000,
      lanCode: 'K7M4-92QX'
    }),
    listDevices: async () => ({ devices }),
    gatewayLink: async () => ({
      ok: true,
      link: null,
      publicAccess: false,
      publicRelayConfigured: false,
      offlineAlertsEnrolled: false,
      publicUrl: null,
      former: []
    }),
    getRelayStatus: async () => ({ status: 'offline' }),
    onRelayStatusChanged: () => () => {},
    getWindowsFirewallStatus: async () => ({ supported: false }),
    setTaskAccess: async ({ deviceId, enabled }) => {
      devices = devices.map((device) =>
        device.deviceId === deviceId ? { ...device, taskAccess: enabled } : device
      )
      return { saved: true }
    },
    revokeDevice: async ({ deviceId }) => {
      devices = devices.filter((device) => device.deviceId !== deviceId)
      return { revoked: true }
    },
    onDevicesChanged: () => () => {}
  }
}

function ControlCenterScene(): React.JSX.Element {
  return (
    <div
      className="flex bg-background"
      style={{ height: `min(${RAIL_HEIGHT_PX}px, calc(100dvh - 32px))` }}
    >
      <div className="flex w-14 shrink-0 flex-col">
        <AppRail listVisible />
      </div>
      <div className="flex min-w-0 flex-1 flex-col justify-end bg-worktree-sidebar">
        <StatusBar floatingTerminalOpen={false} />
      </div>
    </div>
  )
}

async function openTabAndSettle(tab: PhonePairingPopoverTab): Promise<void> {
  openPhonePairingPopover(tab)
  await new Promise((resolve) => setTimeout(resolve, 120))
}

export const pairPopoverOpen = defineFixture({
  width: 472,
  store: SIGNED_IN_STORE,
  setup: setupPhoneRailFixture,
  render: () => <ControlCenterScene />,
  interact: () => openTabAndSettle('pair')
})

export const pairedPopoverOpen = defineFixture({
  width: 472,
  store: SIGNED_IN_STORE,
  setup: setupPhoneRailFixture,
  render: () => <ControlCenterScene />,
  interact: () => openTabAndSettle('paired')
})

function phoneRailWithDevices(deviceCount: number) {
  return defineFixture({
    width: 472,
    store: SIGNED_IN_STORE,
    setup: () => setupPhoneRailFixture(deviceCount),
    render: () => <ControlCenterScene />
  })
}

export const noPairedPhones = phoneRailWithDevices(0)
export const onePairedPhone = phoneRailWithDevices(1)
export const fourPairedPhones = phoneRailWithDevices(4)
export const tenPairedPhones = phoneRailWithDevices(10)
