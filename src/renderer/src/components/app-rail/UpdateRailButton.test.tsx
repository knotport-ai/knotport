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
vi.mock('./ControlCenterRailItem', () => ({
  ControlCenterRailItem: () => (
    <button type="button" data-app-rail-item="control-center">
      Control center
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
const quitAndInstall = vi.fn(async () => {})
const cancelPublicUpdateRestart = vi.fn(async () => {})
const setUpdateCardCollapsed = vi.fn()
let stoppedChats = 0
let closedTerminals = 0

beforeEach(() => {
  stoppedChats = 0
  closedTerminals = 0
  vi.stubGlobal('api', {
    updater: {
      restartNow,
      quitAndInstall,
      cancelPublicUpdateRestart,
      getRestartImpact: async () => ({ chats: stoppedChats, terminals: closedTerminals })
    }
  })
  useAppStore.setState({
    settings: {
      ...getDefaultSettings('/fixture-home'),
      experimentalActivityCenter: false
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

it('sits right above the control center and takes the arrow keys', () => {
  renderRail()
  expect(railItemIds().slice(-3)).toEqual(['update', 'control-center', 'account'])
  const button = screen.getByRole('button', { name: LABEL })
  button.focus()
  fireEvent.keyDown(button, { key: 'ArrowDown' })
  expect(document.activeElement?.textContent).toBe('Control center')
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
  expect(railItemIds()).toEqual([
    'workspaces',
    'tasks',
    'more',
    'update',
    'control-center',
    'account'
  ])
  act(() => useAppStore.setState({ updateStatus: { state: 'idle' } }))
  expect(railItemIds()).toEqual([
    'workspaces',
    'tasks',
    'automations',
    'customize',
    'control-center',
    'account'
  ])
})

it('hands focus to the account button when the install starts', () => {
  renderRail()
  screen.getByRole('button', { name: LABEL }).focus()
  act(() => useAppStore.setState({ updateStatus: { ...READY, installing: true } }))
  expect(document.activeElement?.textContent).toBe('Account')
})

it('waits for running work even after naming what stops, and ignores a held Enter', async () => {
  stoppedChats = 3
  closedTerminals = 1
  renderRail()
  const popover = await openPopover()
  expect(popover.textContent).toContain(
    'Knotport 0.1.10 is ready. Installs automatically when you quit or restart.'
  )
  await screen.findByText('3 chats will stop. 1 terminal will close.')
  expect(document.activeElement).toBe(popover)
  expect(quitAndInstall).not.toHaveBeenCalled()
  expect(screen.queryByRole('button', { name: 'Restart now' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Restart to update' }))
  expect(quitAndInstall).toHaveBeenCalledTimes(1)
  expect(restartNow).not.toHaveBeenCalled()
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
})

it('ends the wait of a restart that running work holds', async () => {
  useAppStore.setState({
    updateStatus: { ...READY, restartWhenIdle: true, restartWaitId: 'shown' }
  })
  renderRail()
  const popover = await openPopover()
  expect(popover.textContent).toContain('Knotport will restart after active work finishes.')
  expect(popover.textContent).not.toContain('Installs automatically')
  fireEvent.click(screen.getByRole('button', { name: 'Restart now' }))
  expect(restartNow).toHaveBeenCalledExactlyOnceWith({ id: 'shown', version: READY.version })
})

it('offers no Restart now for a wait that main has not named', async () => {
  useAppStore.setState({ updateStatus: { ...READY, restartWhenIdle: true } })
  renderRail()
  await openPopover()
  expect(screen.queryByRole('button', { name: 'Restart now' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Restart to update' }))
  expect(quitAndInstall).toHaveBeenCalledOnce()
})

it('says nothing about chats when none will stop, and reopens the card for details', async () => {
  renderRail()
  const popover = await openPopover()
  expect(popover.textContent).not.toContain('will stop')
  fireEvent.click(screen.getByRole('button', { name: 'Show details' }))
  expect(setUpdateCardCollapsed).toHaveBeenCalledWith(false)
  expect(restartNow).not.toHaveBeenCalled()
})

it('waits for running work from the card even when it names that work', async () => {
  stoppedChats = 2
  const onRestart = vi.fn()
  render(
    <UpdateReadyToInstallContent
      version="0.1.10"
      onRestart={onRestart}
      onRestartNow={() => void restartNow()}
      onClose={vi.fn()}
    />
  )
  await screen.findByText('2 chats will stop.')
  expect(screen.queryByRole('button', { name: 'Restart now' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Restart to Update' }))
  expect(onRestart).toHaveBeenCalledTimes(1)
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
  // The second half of a double-click on Restart to Update, which this button replaced.
  fireEvent.click(screen.getByRole('button', { name: 'Restart now' }), { detail: 2 })
  expect(restartNow).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Restart now' }), { detail: 1 })
  expect(restartNow).toHaveBeenCalledTimes(1)
})
