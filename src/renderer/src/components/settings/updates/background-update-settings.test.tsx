// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../../../../shared/knotport-profiles/constants'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'
import { GeneralUpdateSettingsSection } from './GeneralUpdateSettingsSection'

vi.mock('./GeneralRemoteServerUpdates', () => ({ GeneralRemoteServerUpdates: () => null }))

const initialState = useAppStore.getState()
const updateSettings = vi.fn<typeof initialState.updateSettingsOrThrow>(async () => {})
const updater = {
  getVersion: async () => '0.1.12',
  cancelPublicUpdateRestart: vi.fn(async () => {}),
  restartNow: vi.fn(async () => {}),
  quitAndInstall: vi.fn(async () => {}),
  getRestartImpact: vi.fn<() => Promise<{ chats: number; terminals: number }>>(),
  supportsBackgroundInstall: vi.fn<() => Promise<boolean>>()
}

beforeEach(() => {
  vi.stubGlobal('api', {
    updater,
    platform: { get: () => ({ platform: 'darwin', arch: 'arm64' }) }
  })
  updater.supportsBackgroundInstall.mockResolvedValue(true)
  updater.getRestartImpact.mockResolvedValue({ chats: 0, terminals: 0 })
})

afterEach(() => {
  cleanup()
  useAppStore.setState(initialState, true)
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

async function openUpdates(settings: Partial<GlobalSettings> = {}): Promise<void> {
  useAppStore.setState({
    settings: { ...getDefaultSettings('/fixture-home'), ...settings },
    updateSettingsOrThrow: updateSettings
  })
  await act(async () => {
    render(
      <TooltipProvider>
        <GeneralUpdateSettingsSection />
      </TooltipProvider>
    )
  })
}

const modes = (): string[] =>
  screen.getAllByRole('radio').map((mode) => {
    const checked = mode.getAttribute('aria-checked') === 'true'
    return `${mode.textContent}${checked ? '*' : ''}`
  })

it('installs in the background until someone chooses, where the app can', async () => {
  await openUpdates()
  expect(modes()).toEqual(['Off', 'Check', 'Install*'])
  fireEvent.click(screen.getByRole('radio', { name: 'Off' }))
  expect(updateSettings).toHaveBeenCalledWith({
    automaticUpdateMode: 'off',
    automaticUpdates: false
  })
})

it.each([
  ['off', { automaticUpdateMode: 'off' }, ['Off*', 'Check', 'Install']],
  ['notify', { automaticUpdateMode: 'notify' }, ['Off', 'Check*', 'Install']],
  ['the older switch turned off', { automaticUpdates: false }, ['Off', 'Check*', 'Install']]
] as const)('keeps %s', async (_name, settings, expected) => {
  await openUpdates(settings)
  expect(modes()).toEqual(expected)
})

it('offers no background install in a build that cannot do it', async () => {
  updater.supportsBackgroundInstall.mockResolvedValue(false)
  await openUpdates({ automaticUpdateMode: 'auto' })
  expect(modes()).toEqual(['Off', 'Check*'])
})

it('says that a ready update installs on the next quit or restart, and what that stops', async () => {
  updater.getRestartImpact.mockResolvedValue({ chats: 2, terminals: 1 })
  await openUpdates()
  expect(updater.getRestartImpact).not.toHaveBeenCalled()
  act(() =>
    useAppStore.setState({
      updateStatus: { state: 'downloaded', version: '0.1.13', automaticDownload: true }
    })
  )
  screen.getByText('0.1.13 ready. Installs automatically when you quit or restart')
  await screen.findByText('2 chats will stop. 1 terminal will close.')
  expect(screen.queryByRole('button', { name: 'Restart now' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Restart to update' }))
  expect(updater.quitAndInstall).toHaveBeenCalledTimes(1)
  expect(updater.restartNow).not.toHaveBeenCalled()
})

it('names what Restart now stops while the restart waits for running work', async () => {
  updater.getRestartImpact.mockResolvedValue({ chats: 1, terminals: 0 })
  await openUpdates()
  act(() =>
    useAppStore.setState({
      updateStatus: {
        state: 'downloaded',
        version: '0.1.13',
        restartWhenIdle: true,
        restartWaitId: 'shown'
      }
    })
  )
  await screen.findByText('1 chat will stop.')
  expect(screen.queryByRole('button', { name: 'Restart to update' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Restart now' }))
  expect(updater.restartNow).toHaveBeenCalledExactlyOnceWith({ id: 'shown', version: '0.1.13' })
  expect(updater.quitAndInstall).not.toHaveBeenCalled()
})
