// @vitest-environment happy-dom

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../../../shared/knotport-profiles/constants'
import type { AppState } from '@/store/types'
import { useAppStore } from '@/store/index'
import { TooltipProvider } from '@/components/ui/tooltip'
import { replacePairedMobileDevices } from '@/components/mobile/paired-mobile-devices'
import {
  getPhonePairingPopoverState,
  openPhonePairingPopover,
  setPhonePairingPopoverOpen
} from '@/components/mobile/popover/phone-pairing-popover-store'
import { PhoneStatusSegment } from './PhoneStatusSegment'

vi.mock('@/store/index', async () => {
  const { create } = await import('zustand')
  return { useAppStore: create<Partial<AppState>>(() => ({})) }
})
// The popover body has its own suite; here only the strip's button and its anchor matter.
vi.mock('@/components/mobile/popover/PhonePairingPopover', async () => {
  const { PopoverContent } = await import('@/components/ui/popover')
  return {
    PHONE_PAIRING_POPOVER_ID: 'phone-pairing-popover',
    PhonePairingPopoverContent: ({ side }: { side?: 'top' | 'right' }) => (
      <PopoverContent
        id="phone-pairing-popover"
        data-phone-pairing-popover=""
        data-asked-side={side}
      >
        Pair phone body
      </PopoverContent>
    )
  }
})

/** Saved phones come from replacePairedMobileDevices, so the bridge's own list never answers. */
function stubMobileBridge(canPair: boolean): void {
  vi.stubGlobal('api', {
    mobile: {
      canPair,
      listDevices: () => new Promise(() => {}),
      onDevicesChanged: () => () => {}
    }
  })
}

function setMobileSetting(showMobileButton: boolean): void {
  useAppStore.setState({ settings: { ...getDefaultSettings('/fixture-home'), showMobileButton } })
}

function renderStrip(): void {
  render(
    <TooltipProvider delayDuration={0}>
      <div data-knotport-status-bar="">
        <PhoneStatusSegment />
        <button type="button">Keep awake</button>
      </div>
    </TooltipProvider>
  )
}

const phone = (): HTMLElement => screen.getByRole('button', { name: 'Pair phone' })

beforeEach(() => {
  stubMobileBridge(true)
  setPhonePairingPopoverOpen(false)
  replacePairedMobileDevices([])
  setMobileSetting(true)
  // The strip, and so its anchor, shows beside an open list.
  useAppStore.setState({ activeView: 'terminal', sidebarOpen: true })
})

afterEach(() => {
  cleanup()
  act(() => setPhonePairingPopoverOpen(false))
  vi.unstubAllGlobals()
})

it('opens the pairing popover above the strip and returns focus on Escape', async () => {
  renderStrip()
  expect(phone().getAttribute('aria-expanded')).toBe('false')
  await act(async () => {
    fireEvent.click(phone())
  })
  expect(getPhonePairingPopoverState()).toMatchObject({ open: true, tab: 'pair' })
  expect(phone().getAttribute('aria-expanded')).toBe('true')
  expect(phone().getAttribute('aria-pressed')).toBe('true')
  expect(phone().getAttribute('aria-controls')).toBe('phone-pairing-popover')
  const popover = document.querySelector<HTMLElement>('[data-phone-pairing-popover]')!
  expect(popover.dataset.askedSide).toBe('top')
  await act(async () => {
    fireEvent.keyDown(popover, { key: 'Escape' })
  })
  expect(getPhonePairingPopoverState().open).toBe(false)
  await waitFor(() => expect(document.activeElement).toBe(phone()))
})

it('leaves an explicit open to the rail while the strip is folded', () => {
  useAppStore.setState({ sidebarOpen: false })
  renderStrip()
  act(() => openPhonePairingPopover('pair'))
  expect(document.querySelector('[data-phone-pairing-popover]')).toBeNull()
})

it('names the button in a tooltip on keyboard focus', async () => {
  renderStrip()
  act(() => phone().focus())
  expect((await screen.findByRole('tooltip')).textContent).toBe('Pair phone')
})

it('shows the paired dot only while a phone is saved', () => {
  renderStrip()
  expect(phone().querySelector('[data-phone-paired-indicator]')).toBeNull()
  act(() =>
    replacePairedMobileDevices([
      { deviceId: 'saved-phone', name: 'Saved phone', pairedAt: 1, lastSeenAt: 0 }
    ])
  )
  expect(phone().querySelector('[data-phone-paired-indicator]')).not.toBeNull()
})

it('is absent where this host cannot pair', () => {
  stubMobileBridge(false)
  renderStrip()
  expect(screen.queryByRole('button', { name: 'Pair phone' })).toBeNull()
})

it('follows the Mobile setting, still anchors an explicit open, and hands focus on when hidden', () => {
  setMobileSetting(false)
  renderStrip()
  expect(screen.queryByRole('button', { name: 'Pair phone' })).toBeNull()
  act(() => openPhonePairingPopover('paired'))
  expect(document.querySelector('[data-phone-pairing-popover]')).not.toBeNull()
  act(() => setPhonePairingPopoverOpen(false))

  act(() => setMobileSetting(true))
  act(() => phone().focus())
  act(() => setMobileSetting(false))
  expect(document.activeElement?.textContent).toBe('Keep awake')
})
