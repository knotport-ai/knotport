// @vitest-environment happy-dom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useRef } from 'react'
import { toast } from 'sonner'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../../../shared/knotport-profiles/constants'
import { isTopLevelView } from '../../../../shared/ui-chrome/top-level-view'
import { TopLevelViewSchema } from '../../../../shared/rpc-contract/client-ui/client-ui-params'
import { useAppStore } from '@/store/index'
import type { AppState } from '@/store/types'
import { TooltipProvider } from '@/components/ui/tooltip'
import { AppRail } from '@/components/app-rail/AppRail'
import { getCmdJQuickActions } from '@/components/cmd-j/quick-actions'
import type { CmdJQuickActionContext } from '@/components/cmd-j/quick-action-context'
import { sanitizeHydratedActiveView } from '@/store/slices/ui/ui-slice-hydration-sanitizers'
import { showDesktopPairingNotificationToast } from '@/components/mobile/pairing/DesktopPairingNotificationToast'
import { replacePairedMobileDevices } from '@/components/mobile/paired-mobile-devices'
import { registerSettingsAndSidebarIpcBridge } from '@/hooks/app-commands/settings-sidebar-ipc-bridge'
import {
  getPhonePairingPopoverState,
  setPhonePairingPopoverOpen
} from '@/components/mobile/popover/phone-pairing-popover-store'

vi.mock('@/store/index', async () => {
  const { create } = await import('zustand')
  return {
    useAppStore: create<Partial<AppState>>(() => ({
      activeView: 'terminal',
      sidebarBody: 'workspaces',
      sidebarOpen: true,
      updateStatus: { state: 'idle' }
    }))
  }
})
vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), {
    custom: vi.fn(),
    dismiss: vi.fn(),
    error: vi.fn(),
    message: vi.fn(),
    success: vi.fn(),
    warning: vi.fn()
  })
}))
vi.mock('@/lib/keyboard/useShortcutLabel', () => ({ useShortcutKeyComboDetails: () => [] }))
vi.mock('@/components/setup-guide/QuickTipsEntry', () => ({ QuickTipsEntry: () => null }))
vi.mock('@/components/sidebar/chrome/help-menu-controller', () => ({
  useHelpMenuController: () => null
}))
vi.mock('@/components/setup-guide/setup-guide-progress-snapshot', () => ({
  useSetupGuideProgressSnapshot: () => null
}))
vi.mock('@/components/app-rail/ActivityRailButton', () => ({ ActivityRailButton: () => null }))
vi.mock('@/components/app-rail/AppRailAccountMenu', () => ({
  AppRailAccountMenu: () => (
    <button type="button" data-app-rail-item="account">
      Account
    </button>
  )
}))
// The popover body has its own suite; here only the rail anchor and the ways in matter.
vi.mock('@/components/mobile/popover/PhonePairingPopover', async () => {
  const { PopoverContent } = await import('@/components/ui/popover')
  return {
    PHONE_PAIRING_POPOVER_ID: 'phone-pairing-popover',
    PhonePairingPopoverContent: () => (
      <PopoverContent id="phone-pairing-popover" data-phone-pairing-popover="">
        Pair phone body
      </PopoverContent>
    )
  }
})
// The panel has its own suite; here its place on the rail and the explicit ways to the phone panel matter.
vi.mock('@/components/status-bar/control-center/ControlCenter', async () => {
  const { ControlCenterButton } =
    await import('@/components/status-bar/control-center/ControlCenterButton')
  const { PhonePairingPanel } =
    await import('@/components/status-bar/control-center/PhonePairingPanel')
  return {
    ControlCenter: ({ tabStop }: { tabStop: boolean }) => {
      const ref = useRef<HTMLButtonElement>(null)
      return (
        <div data-testid="control-center-loaded">
          <ControlCenterButton ref={ref} tabStop={tabStop} />
          <PhonePairingPanel anchorRef={ref} />
        </div>
      )
    }
  }
})
const railCapacity = vi.hoisted(() => vi.fn(() => Number.POSITIVE_INFINITY))
vi.mock(import('@/components/app-rail/AppRailMoreMenu'), async (importOriginal) => ({
  ...(await importOriginal()),
  useAppRailSlotCapacity: railCapacity
}))

const openSettingsPage = vi.fn()
const openSettingsTarget = vi.fn()
const resolved = async (): Promise<void> => {}
const quickActionContext: CmdJQuickActionContext = {
  activeView: 'terminal',
  activeWorktreeId: null,
  activeWorktree: null,
  isLoading: false,
  sshStatus: null,
  runtimeMode: 'local-desktop',
  activeGroupId: null,
  openNewBrowserTab: resolved,
  openBrowserUrl: resolved,
  openNewMarkdownFile: resolved,
  openNewTerminalTab: resolved,
  openCreateWorkspace: () => {},
  deleteActiveWorkspace: () => {},
  openAddQuickCommand: () => {}
}

/**
 * Any bridge subscription returns a no-op unsubscribe and pending-launch reads are absent (the bridge calls them
 * optionally); only the named members behave.
 */
function apiStub(members: Record<string, unknown> = {}): unknown {
  const noop = (): (() => void) => () => {}
  return new Proxy(noop, {
    get: (_target, key) => {
      if (typeof key !== 'string' || key === 'then') {
        return undefined
      }
      if (key in members) {
        return members[key]
      }
      return key.startsWith('consume') ? undefined : apiStub()
    }
  })
}

function stubMobileApi(mobile: Record<string, unknown>): void {
  vi.stubGlobal('api', apiStub({ mobile: apiStub(mobile) }))
}

beforeEach(() => {
  stubMobileApi({ canPair: true })
  setPhonePairingPopoverOpen(false)
  replacePairedMobileDevices([])
  useAppStore.setState({
    activeView: 'terminal',
    openSettingsPage,
    openSettingsTarget,
    setActiveView: (activeView) => useAppStore.setState({ activeView }),
    settings: { ...getDefaultSettings('/fixture-home'), showMobileButton: true }
  })
})

afterEach(() => {
  cleanup()
  act(() => setPhonePairingPopoverOpen(false))
  vi.unstubAllGlobals()
  railCapacity.mockReset()
  railCapacity.mockReturnValue(Number.POSITIVE_INFINITY)
  vi.clearAllMocks()
})

function renderRail(): void {
  render(
    <TooltipProvider delayDuration={0}>
      <AppRail listVisible />
    </TooltipProvider>
  )
}

function railItemIds(): string[] {
  return Array.from(document.querySelectorAll<HTMLElement>('[data-app-rail-item]')).map(
    (item) => item.dataset.appRailItem ?? ''
  )
}

it('keeps one control center right above the account button, whether or not the list is open', async () => {
  renderRail()
  expect(railItemIds().slice(-2)).toEqual(['control-center', 'account'])
  expect(await screen.findByRole('button', { name: 'Control center' })).toBeTruthy()
  act(() => useAppStore.setState({ sidebarOpen: false }))
  expect(railItemIds().slice(-2)).toEqual(['control-center', 'account'])
})

it('offers no pairing action where this host cannot pair', () => {
  stubMobileApi({ canPair: false })
  expect(
    getCmdJQuickActions()
      .find((action) => action.id === 'pair-phone')
      ?.isAvailable(quickActionContext)
  ).toEqual({ available: false, reason: 'client-action-unsupported' })
})

it('honors the Mobile setting yet still anchors an explicit open', async () => {
  useAppStore.setState({
    settings: { ...getDefaultSettings('/fixture-home'), showMobileButton: false }
  })
  renderRail()
  await screen.findByTestId('control-center-loaded')
  const action = getCmdJQuickActions().find((candidate) => candidate.id === 'pair-phone')
  expect(action?.title).toBe('Pair a phone')
  await act(async () => {
    await action?.run(quickActionContext)
  })
  expect(getPhonePairingPopoverState()).toMatchObject({ open: true, tab: 'pair' })
  expect(document.querySelector('[data-phone-pairing-popover]')).not.toBeNull()
  expect(useAppStore.getState().activeView).toBe('terminal')
})

it('opens the Paired tab from the pairing toast’s Manage, and keeps runtime clients in Settings', async () => {
  const deps = {
    openSettingsPage,
    openSettingsTarget,
    revokeDevice: vi.fn(async () => ({ revoked: true })),
    revokeRuntimeAccess: vi.fn(async () => ({ revoked: true }))
  }
  showDesktopPairingNotificationToast(
    {
      kind: 'device-paired',
      deviceId: 'dev-phone-1',
      deviceName: 'Test iPhone',
      scope: 'mobile',
      source: 'private',
      pairedAt: 1_760_000_000_000
    },
    deps
  )
  render(<>{vi.mocked(toast.custom).mock.calls[0]?.[0]('desktop-pairing:dev-phone-1')}</>)
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Manage' }))
  })
  expect(getPhonePairingPopoverState()).toMatchObject({ open: true, tab: 'paired' })
  expect(toast.dismiss).toHaveBeenCalledWith('desktop-pairing:dev-phone-1')
  expect(openSettingsPage).not.toHaveBeenCalled()
  cleanup()

  showDesktopPairingNotificationToast(
    {
      kind: 'device-paired',
      deviceId: 'dev-web-1',
      deviceName: 'Browser',
      scope: 'runtime',
      source: 'private',
      pairedAt: 1_760_000_000_000
    },
    deps
  )
  render(<>{vi.mocked(toast.custom).mock.calls[1]?.[0]('desktop-pairing:dev-web-1')}</>)
  fireEvent.click(screen.getByRole('button', { name: 'Manage' }))
  expect(openSettingsTarget).toHaveBeenCalledWith(expect.objectContaining({ pane: 'servers' }))
  expect(openSettingsPage).toHaveBeenCalled()
})

it('offers to pair again from the unpaired-device notice', async () => {
  stubMobileApi({
    canPair: true,
    consumePendingUnpairedDeviceAuthFailure: async () => true,
    onUnpairedDeviceAuthFailure: () => () => {}
  })
  const unsubs: (() => void)[] = []
  registerSettingsAndSidebarIpcBridge(unsubs)
  await act(async () => {
    await Promise.resolve()
  })
  const notice = vi
    .mocked(toast.warning)
    .mock.calls.find(([title]) => title === 'A device tried to connect but is not paired')
  const action = notice?.[1]?.action
  if (!action || typeof action !== 'object' || !('onClick' in action)) {
    throw new Error('The unpaired-device notice has no action')
  }
  expect(action.label).toBe('Pair a phone')
  // The toast's own action button: render it as sonner would and press it.
  render(
    <button type="button" onClick={action.onClick}>
      {action.label}
    </button>
  )
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Pair a phone' }))
  })
  expect(getPhonePairingPopoverState()).toMatchObject({ open: true, tab: 'pair' })
  expect(openSettingsPage).not.toHaveBeenCalled()
  for (const unsub of unsubs) {
    unsub()
  }
})

it('reserves its own fixed rail slot so short windows fold destinations before clipping the control center', () => {
  // With Activity off and 2 top destinations shown (tasks + automations), the rail needs 6 slots:
  // workspaces + tasks + automations + customize + control center + account.
  // At capacity 5, the control center and Account stay unclipped while the 2nd destination folds into More.
  useAppStore.setState({
    settings: {
      ...getDefaultSettings('/fixture-home'),
      showMobileButton: true,
      experimentalActivityCenter: false
    }
  })
  railCapacity.mockReturnValue(5)
  renderRail()
  expect(railItemIds()).toEqual(['workspaces', 'tasks', 'more', 'control-center', 'account'])
})

it('hydrates a persisted or peer-sent Phone page back to the workspace', () => {
  expect(isTopLevelView('mobile')).toBe(false)
  expect(sanitizeHydratedActiveView('mobile')).toBe('terminal')
  expect(TopLevelViewSchema.parse('mobile')).toBe('terminal')
})
