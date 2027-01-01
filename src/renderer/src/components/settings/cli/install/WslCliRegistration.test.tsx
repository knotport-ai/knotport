// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import type { CliInstallStatus } from '../../../../../../shared/cli/cli-install-types'
import { WslCliRegistration } from './WslCliRegistration'

vi.mock('@/runtime/hosts/capabilities/windows-terminal-capabilities', () => ({
  useWindowsTerminalCapabilities: () => ({ wslAvailable: true })
}))

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const installed: CliInstallStatus = {
  platform: 'win32',
  commandName: 'knotport-ide',
  commandPath: '~/.local/bin/knotport-ide',
  pathDirectory: '~/.local/bin',
  pathConfigured: true,
  launcherPath: null,
  installMethod: 'wrapper',
  supported: true,
  state: 'installed',
  currentTarget: null,
  unsupportedReason: null,
  detail: null
}

it('offers one way to check again when the first WSL check fails', async () => {
  const getWslInstallStatus = vi.fn(async (): Promise<CliInstallStatus> => {
    throw new Error('wsl.exe exited with code 1')
  })
  vi.stubGlobal('api', { cli: { getWslInstallStatus } })
  render(<WslCliRegistration currentPlatform="win32" />)
  await act(async () => {})
  // Nothing is known, so the switch doesn't read as off and the header's refresh keeps its place unseen.
  const hidden = (element: HTMLElement): boolean => element.closest('.invisible') !== null
  expect(screen.getByText('Couldn’t load CLI status')).toBeTruthy()
  expect(hidden(screen.getByRole('switch'))).toBe(true)
  expect(hidden(screen.getByRole('button', { name: 'Refresh WSL CLI status' }))).toBe(true)

  getWslInstallStatus.mockResolvedValueOnce(installed)
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  })
  expect(getWslInstallStatus).toHaveBeenLastCalledWith({ wakeWslDistro: true })
  expect(screen.queryByText('Couldn’t load CLI status')).toBeNull()
  expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('true')
  expect(hidden(screen.getByRole('switch'))).toBe(false)
  expect(hidden(screen.getByRole('button', { name: 'Refresh WSL CLI status' }))).toBe(false)
})

it('keeps a known WSL status when checking again fails, with Refresh as the one way to retry', async () => {
  const shown = vi.spyOn(toast, 'error').mockImplementation(() => '')
  const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  const getWslInstallStatus = vi.fn(async (): Promise<CliInstallStatus> => installed)
  vi.stubGlobal('api', { cli: { getWslInstallStatus } })
  render(<WslCliRegistration currentPlatform="win32" />)
  await act(async () => {})

  getWslInstallStatus.mockRejectedValueOnce(new Error('wsl.exe exited with code 1'))
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Refresh WSL CLI status' }))
  })

  expect(shown).toHaveBeenCalledWith('Couldn’t refresh CLI status')
  expect(logged).toHaveBeenCalledWith('[cli] WSL install status read failed', expect.any(Error))
  expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('true')
  expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
  expect(screen.getAllByRole('button', { name: 'Refresh WSL CLI status' })).toHaveLength(1)
  expect(document.body.textContent).not.toMatch(/wsl\.exe/)
})
