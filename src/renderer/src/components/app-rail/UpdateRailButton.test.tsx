// @vitest-environment happy-dom

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../../../shared/knotport-profiles/constants'
import type { UpdateStatus } from '../../../../shared/updater/update-status-types'
import { useAppStore } from '@/store/index'
import type { AppState } from '@/store/types'
import { TooltipProvider } from '@/components/ui/tooltip'
import { UpdateReadyToInstallContent } from '@/components/maintenance/update-card/UpdateDownloadCardContent'
import { AppRail } from './AppRail'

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
vi.mock('@/components/sidebar/chrome/help-menu-controller', () => ({
  useHelpMenuController: () => null
}))
vi.mock('@/components/setup-guide/setup-guide-progress-snapshot', () => ({
  useSetupGuideProgressSnapshot: () => null
}))
vi.mock('./ActivityRailButton', () => ({ ActivityRailButton: () => null }))
vi.mock('./WorkspaceBoardRailButton', () => ({ WorkspaceBoardRailButton: () => null }))
vi.mock('./PhoneRailButton', () => ({
  usePhoneRailButtonShown: () => true,
  PhoneRailButton: () => (
    <button type="button" data-app-rail-item="phone">
      Phone
    </button>
  )
}))
vi.mock('./AppRailAccountMenu', () => ({
  AppRailAccountMenu: () => (
    <button type="button" data-app-rail-item="account">
      Account
    </button>
  )
}))
const railCapacity = vi.hoisted(() => vi.fn(() => Number.POSITIVE_INFINITY))
vi.mock(import('./AppRailMoreMenu'), async (importOriginal) => ({
  ...(await importOriginal()),
  useAppRailSlotCapacity: railCapacity
}))

const READY: UpdateStatus = { state: 'downloaded', version: '0.1.10' }
const LABEL = 'Restart to finish update'
const restartNow = vi.fn(async () => {})
const cancelPublicUpdateRestart = vi.fn(async () => {})
const setUpdateCardCollapsed = vi.fn()
let stoppedChats = 0

beforeEach(() => {
  stoppedChats = 0
  vi.stubGlobal('api', {
    updater: {
      restartNow,
      cancelPublicUpdateRestart,
      getRestartImpact: async () => ({ chats: stoppedChats })
    }
  })
  useAppStore.setState({
    settings: {
      ...getDefaultSettings('/fixture-home'),
      experimentalActivityCenter: false,
      workspaceBoardAvailable: false
    },
    updateStatus: READY,
    setUpdateCardCollapsed
  })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  railCapacity.mockReturnValue(Number.POSITIVE_INFINITY)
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

async function openPopover(): Promise<HTMLElement> {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: LABEL }))
  })
  return screen.getByRole('dialog', { name: LABEL })
}

it('sits right above Phone and takes the arrow keys', () => {
  renderRail()
  expect(railItemIds().slice(-3)).toEqual(['update', 'phone', 'account'])
  const button = screen.getByRole('button', { name: LABEL })
  button.focus()
  fireEvent.keyDown(button, { key: 'ArrowDown' })
  expect(document.activeElement?.textContent).toBe('Phone')
  fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' })
  expect(document.activeElement).toBe(button)
  expect(button.tabIndex).toBe(0)
})

it.each([
  ['nothing is downloaded', { state: 'available', version: '0.1.10', changelog: null }],
  ['the install has started', { ...READY, installing: true }],
  ['the team schedules the restart', { ...READY, requiredByTeam: true }]
] satisfies [string, UpdateStatus][])('takes no space when %s', (_name, updateStatus) => {
  useAppStore.setState({ updateStatus })
  renderRail()
  expect(railItemIds()).not.toContain('update')
})

it('stays out of clients that cannot restart the app', () => {
  vi.stubGlobal('api', { updater: {} })
  renderRail()
  expect(railItemIds()).not.toContain('update')
})

it('reserves its slot so a short window folds pages instead of clipping it', () => {
  railCapacity.mockReturnValue(6)
  renderRail()
  expect(railItemIds()).toEqual(['workspaces', 'tasks', 'more', 'update', 'phone', 'account'])
  act(() => useAppStore.setState({ updateStatus: { state: 'idle' } }))
  expect(railItemIds()).toEqual([
    'workspaces',
    'tasks',
    'automations',
    'customize',
    'phone',
    'account'
  ])
})

it('hands focus to the account button when the install starts', () => {
  renderRail()
  screen.getByRole('button', { name: LABEL }).focus()
  act(() => useAppStore.setState({ updateStatus: { ...READY, installing: true } }))
  expect(document.activeElement?.textContent).toBe('Account')
})

it('restarts at once from the popover, without pressing it for a held Enter', async () => {
  stoppedChats = 3
  renderRail()
  const popover = await openPopover()
  expect(popover.textContent).toContain('Knotport 0.1.10 is ready.')
  await screen.findByText('3 chats will stop.')
  expect(document.activeElement).toBe(popover)
  expect(restartNow).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Restart now' }))
  expect(restartNow).toHaveBeenCalledTimes(1)
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
})

it('says nothing about chats when none will stop, and reopens the card for details', async () => {
  renderRail()
  const popover = await openPopover()
  expect(popover.textContent).not.toContain('will stop')
  fireEvent.click(screen.getByRole('button', { name: 'Show details' }))
  expect(setUpdateCardCollapsed).toHaveBeenCalledWith(false)
  expect(restartNow).not.toHaveBeenCalled()
})

it('offers both choices on the card while the restart waits', async () => {
  stoppedChats = 1
  render(
    <UpdateReadyToInstallContent
      version="0.1.10"
      restartWhenIdle
      onRestart={vi.fn()}
      onRestartNow={() => void restartNow()}
      onClose={vi.fn()}
    />
  )
  await screen.findByText('1 chat will stop.')
  fireEvent.click(screen.getByRole('button', { name: 'Cancel restart' }))
  expect(cancelPublicUpdateRestart).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: 'Restart now' }))
  expect(restartNow).toHaveBeenCalledTimes(1)
})
