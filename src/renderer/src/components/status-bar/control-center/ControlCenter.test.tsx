// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import React, { type ReactNode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../../../../shared/knotport-profiles/constants'
import type { ComputerAwakeStatus } from '../../../../../shared/app-lifecycle/computer-awake-mode'
import type { ProviderRateLimits } from '../../../../../shared/agent-usage/rate-limits/rate-limit-types'
import type { AppState } from '@/store/types'
import { useAppStore } from '@/store/index'
import { TooltipProvider } from '@/components/ui/tooltip'
import { replacePairedMobileDevices } from '@/components/mobile/paired-mobile-devices'
import {
  getPhonePairingPopoverState,
  openPhonePairingPopover,
  setPhonePairingPopoverOpen
} from '@/components/mobile/popover/phone-pairing-popover-store'
import type { StatusBarAttentionView } from '../attention/StatusBarAttention'
import type { StatusBarResourcesView } from '../composition/StatusBarResources'
import { ControlCenter } from './ControlCenter'

type Views = {
  attention: StatusBarAttentionView
  resources: StatusBarResourcesView
  blocked: boolean
  over: object
}
const views = vi.hoisted((): Views => ({
  attention: { notice: null, open: () => {} },
  resources: { terminals: null, warning: '', open: null },
  blocked: false,
  over: {}
}))
vi.mock('@/store/index', async () => {
  const { create } = await import('zustand')
  return { useAppStore: create<Partial<AppState>>(() => ({})) }
})
vi.mock('@/lib/knotport-team-policy', () => ({
  useKnotportTeamFeatureBlocked: () => views.blocked
}))
vi.mock('../attention/StatusBarAttention', () => ({
  StatusBarAttention: ({ children }: { children: (v: unknown) => ReactNode }) =>
    children(views.attention)
}))
vi.mock('../composition/StatusBarResources', () => ({
  StatusBarResources: ({ children }: { children: (v: unknown) => ReactNode }) =>
    children(views.resources)
}))
// The panel body has its own suite; here only its place and its focus matter.
vi.mock('@/components/mobile/popover/PhonePairingPopover', async () => {
  const { PopoverContent } = await import('@/components/ui/popover')
  return {
    PhonePairingPopoverContent: (props: React.ComponentProps<typeof PopoverContent>) => (
      <PopoverContent {...props} data-phone-pairing-popover="">
        <button type="button">Pair phone body</button>
      </PopoverContent>
    )
  }
})

vi.mock('../composition/use-status-bar-controller', () => ({
  useStatusBarController: () => {
    const [open, setOpen] = React.useState(false)
    return {
      ...controllerBase,
      ...views.over,
      usageMenuOpen: open,
      handleUsageMenuOpenChange: setOpen
    }
  }
}))
vi.mock('../composition/StatusBarVisibilityMenu', () => ({
  StatusBarVisibilityMenu: ({ controller }: { controller: { menuOpen: boolean } }) => (
    <span data-testid="choices" data-open={controller.menuOpen} />
  )
}))
vi.mock('../usage/UsagePercentageDisplayChangeNotice', () => ({
  UsagePercentageDisplayChangeNotice: ({ children }: { children: ReactNode }) => children
}))

const codex: ProviderRateLimits = {
  provider: 'codex',
  status: 'ok',
  updatedAt: 1,
  error: null,
  session: null,
  weekly: { usedPercent: 41, windowMinutes: 10_080, resetsAt: null, resetDescription: null }
}

let notifyAwake: (status: ComputerAwakeStatus) => void
const updateSettings = vi.fn()
const controllerBase = {
  anyFetching: false,
  canSignInFromUsageRow: () => false,
  handleManageAccounts: vi.fn(),
  handleOpenProviderAccounts: vi.fn(),
  handleRefresh: vi.fn(),
  handleUsageDetails: vi.fn(),
  isRefreshing: false,
  remoteOwner: { label: 'build-box', environmentId: null },
  hasVisibleUsageMeters: true,
  menuOpen: false,
  ownerUsage: { rateLimits: {} },
  setMenuOpen: vi.fn(),
  setMenuPoint: vi.fn(),
  rosterProviders: [codex],
  showPorts: true,
  showResourceUsage: false,
  showSsh: true,
  usageMenuFocusHandoff: {
    reset: () => {},
    onPointerDownOutside: () => {},
    onCloseAutoFocus: () => {}
  },
  usagePercentageDisplay: 'used'
}

const NO_CHANGES = {}

function Harness({ over = NO_CHANGES }: { over?: object }): React.JSX.Element {
  views.over = over
  return (
    <TooltipProvider>
      <ControlCenter tabStop />
    </TooltipProvider>
  )
}

const trigger = (): HTMLElement => screen.getByRole('button', { name: 'Control center' })
const described = (): string =>
  document.getElementById(trigger().getAttribute('aria-describedby') ?? '')?.textContent ?? ''
const row = (id: string): HTMLElement | null =>
  document.querySelector<HTMLElement>(`[data-control-center-row="${id}"]`)
async function openMenu(): Promise<HTMLElement> {
  fireEvent.keyDown(trigger(), { key: 'Enter' })
  return screen.findByRole('menu', { name: 'Control center' })
}

beforeEach(() => {
  vi.clearAllMocks()
  const idle: StatusBarAttentionView = { notice: null, open: vi.fn() }
  const resources: StatusBarResourcesView = { terminals: '3 terminals', warning: '', open: vi.fn() }
  views.attention = idle
  views.resources = resources
  views.blocked = false
  vi.stubGlobal('api', {
    mobile: {
      canPair: true,
      listDevices: () => new Promise(() => {}),
      onDevicesChanged: () => () => {}
    },
    agentAwake: {
      getStatus: async () => ({ mode: 'off', active: false }),
      onChanged: (callback: typeof notifyAwake) => {
        notifyAwake = callback
        return () => {}
      }
    },
    memory: {
      onResourceWindowVisibility: () => () => {},
      resourceWindowVisible: async () => false
    }
  })
  replacePairedMobileDevices([])
  setPhonePairingPopoverOpen(false)
  useAppStore.setState({
    activeView: 'terminal',
    sidebarOpen: true,
    settings: { ...getDefaultSettings('/fixture-home'), computerAwakeMode: 'off' },
    updateSettings
  })
})
afterEach(() => {
  cleanup()
  act(() => setPhonePairingPopoverOpen(false))
  vi.unstubAllGlobals()
})

it('rests as one icon button and marks it only when something waits', () => {
  const { rerender } = render(<Harness />)
  expect(screen.getAllByRole('button')).toEqual([trigger()])
  expect(trigger().textContent).toBe('')
  expect(trigger().querySelector('[data-control-center-attention]')).toBeNull()
  expect(described()).toBe('41% used')

  act(() =>
    replacePairedMobileDevices([
      { deviceId: 'saved', name: 'Saved phone', pairedAt: 1, lastSeenAt: 0 }
    ])
  )
  views.attention = { notice: { label: '3 ready', needsAttention: true }, open: vi.fn() }
  rerender(<Harness over={{}} />)
  expect(trigger().querySelector('[data-control-center-attention]')).not.toBeNull()
  expect(described()).toBe('41% used. Phone paired. 3 ready')
})

it('offers what it tracks on a right-click', () => {
  render(<Harness />)
  fireEvent.contextMenu(trigger())
  expect(controllerBase.setMenuOpen).toHaveBeenCalledWith(true)
})

it('offers to set usage up when no agent reports any', async () => {
  render(<Harness over={{ rosterProviders: [], remoteOwner: null }} />)
  const menu = await openMenu()
  fireEvent.click(within(menu).getByRole('menuitem', { name: 'Configure usage tracking' }))
  expect(controllerBase.handleManageAccounts).toHaveBeenCalledOnce()
})

it('holds usage, four rows, the light switch and two links in one status surface', async () => {
  render(<Harness />)
  const menu = await openMenu()
  expect(menu.classList.contains('status-popover')).toBe(true)
  expect(
    Array.from(menu.querySelectorAll<HTMLElement>('[data-control-center-row]'), (element) => [
      element.dataset.controlCenterRow,
      element.textContent
    ])
  ).toEqual([
    ['phone', 'PhoneNot paired'],
    ['keep-awake', 'Keep awakeUse system sleep settingsOff'],
    ['resources', 'Resources3 terminals'],
    ['updates', 'UpdatesUp to date']
  ])
  expect(row('updates')?.getAttribute('aria-disabled')).toBe('true')
  expect(within(menu).getByRole('menuitemcheckbox', { name: 'Dark mode' })).toBeTruthy()
  fireEvent.click(within(menu).getByRole('menuitem', { name: 'Usage details' }))
  expect(controllerBase.handleUsageDetails).toHaveBeenCalledOnce()
})

it('switches keep awake in place and fills the icon only while the computer is held awake', async () => {
  render(<Harness />)
  const menu = await openMenu()
  fireEvent.click(row('keep-awake')!)
  const mode = (name: string): HTMLElement =>
    screen.getByRole('menuitemradio', { name: new RegExp(`^${name}`) })
  await screen.findAllByRole('menuitemradio')
  expect(mode('Off').getAttribute('aria-checked')).toBe('true')
  fireEvent.click(mode('Agent'))
  expect(updateSettings).toHaveBeenCalledWith({
    computerAwakeMode: 'auto',
    keepComputerAwakeWhileAgentsRun: true
  })
  expect(screen.getByRole('menu', { name: 'Control center' })).toBe(menu)

  act(() =>
    useAppStore.setState((state) => ({
      settings: state.settings && {
        ...state.settings,
        computerAwakeMode: 'auto',
        keepComputerAwakeWhileAgentsRun: true
      }
    }))
  )
  const face = (): string | undefined =>
    row('keep-awake')?.querySelector<SVGElement>('[data-awake-face]')?.dataset.awakeFace
  expect(face()).toBe('idle')
  act(() => notifyAwake({ mode: 'auto', active: true }))
  expect(face()).toBe('auto')
})

it('leaves out what this computer cannot offer', async () => {
  views.blocked = true
  views.resources = { terminals: null, warning: '', open: null }
  Reflect.set(window.api.mobile, 'canPair', false)
  render(<Harness />)
  await openMenu()
  expect(row('phone')).toBeNull()
  expect(row('keep-awake')).toBeNull()
  expect(row('resources')).toBeNull()
  expect(row('updates')).not.toBeNull()
})

it('puts the phone panel in its own place and gives focus back to the button', async () => {
  render(<Harness />)
  await openMenu()
  fireEvent.click(row('phone')!)
  await waitFor(() =>
    expect(getPhonePairingPopoverState()).toMatchObject({ open: true, tab: 'pair' })
  )
  expect(screen.queryByRole('menu', { name: 'Control center' })).toBeNull()
  const popover = document.querySelector<HTMLElement>('[data-phone-pairing-popover]')!
  fireEvent.keyDown(popover, { key: 'Escape' })
  expect(getPhonePairingPopoverState().open).toBe(false)
  await waitFor(() => expect(document.activeElement).toBe(trigger()))
})

it('answers an explicit phone request while the sidebar is folded', async () => {
  useAppStore.setState({ sidebarOpen: false })
  render(<Harness />)
  act(() => openPhonePairingPopover('pair'))
  await waitFor(() => expect(document.querySelector('[data-phone-pairing-popover]')).not.toBeNull())
})

it('opens updates and resources after the menu has closed', async () => {
  const openUpdates = vi.fn()
  const openResources = vi.fn()
  views.attention = { notice: { label: '3 ready', needsAttention: true }, open: openUpdates }
  views.resources = { terminals: null, warning: 'Daemon unreachable', open: openResources }
  render(<Harness />)
  await openMenu()
  expect(row('resources')?.textContent).toContain('Daemon unreachable')
  fireEvent.click(row('updates')!)
  await waitFor(() => expect(openUpdates).toHaveBeenCalledOnce())
  await openMenu()
  fireEvent.click(row('resources')!)
  await waitFor(() => expect(openResources).toHaveBeenCalledOnce())
})
