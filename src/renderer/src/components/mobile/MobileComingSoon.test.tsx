// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../../../shared/knotport-profiles/constants'
import { useAppStore } from '@/store/index'
import type { AppState } from '@/store/types'
import { TooltipProvider } from '@/components/ui/tooltip'
import { AppRail } from '@/components/app-rail/AppRail'
import SidebarNav from '@/components/sidebar/chrome/SidebarNav'
import { getCmdJQuickActions } from '@/components/cmd-j/quick-actions'
import { sanitizeHydratedActiveView } from '@/store/slices/ui/ui-slice-hydration-sanitizers'
import { activateRailDestination } from '@/components/app-rail/app-rail-destinations'
import { canPairMobile } from './mobile-availability'
import MobilePage from './MobilePage'

vi.mock('@/store/index', async () => {
  const { create } = await import('zustand')
  return {
    useAppStore: create<Partial<AppState>>(() => ({
      activeView: 'terminal',
      sidebarBody: 'workspaces',
      sidebarOpen: true
    }))
  }
})
vi.mock('@/lib/keyboard/useShortcutLabel', () => ({ useShortcutKeyComboDetails: () => [] }))
vi.mock('@/components/setup-guide/QuickTipsEntry', () => ({ QuickTipsEntry: () => null }))
vi.mock('@/components/sidebar/chrome/SidebarTaskNavButton', () => ({
  SidebarTaskNavButton: () => null
}))
vi.mock('@/components/sidebar/chrome/help-menu-controller', () => ({
  useHelpMenuController: () => null
}))
vi.mock('@/components/setup-guide/setup-guide-progress-snapshot', () => ({
  useSetupGuideProgressSnapshot: () => null
}))
vi.mock('@/components/app-rail/ActivityRailButton', () => ({ ActivityRailButton: () => null }))
vi.mock('@/components/app-rail/WorkspaceBoardRailButton', () => ({
  WorkspaceBoardRailButton: () => null
}))
vi.mock('@/components/app-rail/AppRailAccountMenu', () => ({ AppRailAccountMenu: () => null }))
const railCapacity = vi.hoisted(() => vi.fn(() => Number.POSITIVE_INFINITY))
vi.mock(import('@/components/app-rail/AppRailMoreMenu'), async (importOriginal) => ({
  ...(await importOriginal()),
  useAppRailSlotCapacity: railCapacity
}))

const openMobilePage = vi.fn()

const gatewayLink = vi.fn()
const listDevices = vi.fn()
const getPairingQR = vi.fn()

beforeEach(() => {
  vi.stubGlobal('api', { mobile: { canPair: true, gatewayLink, listDevices, getPairingQR } })
  useAppStore.setState({
    openMobilePage,
    setActiveView: (activeView) => useAppStore.setState({ activeView }),
    activeView: 'terminal'
  })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  railCapacity.mockReset()
  vi.clearAllMocks()
})

function renderNavigation(rail: boolean): void {
  useAppStore.setState({
    settings: {
      ...getDefaultSettings('/fixture-home'),
      experimentalAppRail: rail,
      showMobileButton: true
    }
  })
  render(
    <TooltipProvider delayDuration={0}>
      {rail ? <AppRail listVisible /> : <SidebarNav />}
    </TooltipProvider>
  )
}

it.each([true, false])('keeps the muted Phone entry inert (rail %s)', async (rail) => {
  renderNavigation(rail)
  const phone = screen.getByRole('button', {
    name: rail ? 'Phone · Coming soon' : 'Phone Coming soon'
  })
  expect(phone.hasAttribute('disabled')).toBe(true)
  expect(phone.hasAttribute('aria-current')).toBe(false)
  expect(phone.classList.contains('cursor-default')).toBe(true)
  expect(phone.className).not.toContain('hover:')
  if (rail) {
    expect(phone.classList.contains('text-muted-foreground')).toBe(true)
    const trigger = phone.closest('[data-slot="tooltip-trigger"]')
    if (!trigger) {
      throw new Error('Missing Phone tooltip trigger')
    }
    fireEvent.pointerMove(trigger, { pointerType: 'mouse' })
    expect((await screen.findByRole('tooltip')).textContent).toBe('Phone · Coming soon')
    fireEvent.click(trigger)
  } else {
    expect(phone.classList.contains('text-worktree-sidebar-foreground/45')).toBe(true)
    expect(phone.textContent).toContain('Coming soon')
  }
  fireEvent.click(phone)
  expect(openMobilePage).not.toHaveBeenCalled()
  expect(useAppStore.getState().activeView).toBe('terminal')
})

it('disables the folded Phone menu item and ignores direct rail activation from Settings', async () => {
  railCapacity.mockReturnValue(3)
  renderNavigation(true)
  fireEvent.pointerDown(screen.getByRole('button', { name: 'More' }), { button: 0, ctrlKey: false })
  const row = await screen.findByRole('menuitem', { name: 'Phone · Coming soon' })
  expect(row.getAttribute('aria-disabled')).toBe('true')
  fireEvent.click(row)
  expect(openMobilePage).not.toHaveBeenCalled()
  useAppStore.setState({ activeView: 'settings' })
  activateRailDestination('mobile')
  expect(useAppStore.getState().activeView).toBe('settings')
})

it('restores the workspace for persisted or stale mobile views without mounting any controls', () => {
  expect(sanitizeHydratedActiveView('mobile')).toBe('terminal')
  useAppStore.setState({ activeView: 'mobile' })
  const { container } = render(<MobilePage />)
  expect(container.childElementCount).toBe(0)
  expect(useAppStore.getState().activeView).toBe('terminal')
  expect(gatewayLink).not.toHaveBeenCalled()
  expect(listDevices).not.toHaveBeenCalled()
  expect(getPairingQR).not.toHaveBeenCalled()
})

it('keeps mobile pairing out of settings and the command palette on a capable desktop', () => {
  expect(canPairMobile()).toBe(false)
  expect(getCmdJQuickActions().some((action) => action.id === 'pair-phone')).toBe(false)
})
