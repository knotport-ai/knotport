// @vitest-environment happy-dom
import { StrictMode } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../../../shared/knotport-profiles/constants'
import type { GlobalSettings } from '../../../../shared/settings/global-settings-types'
import type { ComputerUsePermissionStatusResult } from '../../../../shared/computer/computer-use-permissions-types'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { ConfirmationDialogContext } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { i18n } from '@/i18n/i18n'
import { ComputerUsePane } from '@/components/settings/computer-use/ComputerUsePane'
import { useAppStore } from '@/store/index'
import { ComputerUseStartup } from './ComputerUseStartup'
import { offerComputerUsePermissions, initializeComputerUseSkill } from './computer-use-startup'

vi.mock('@/components/settings/computer-use/ComputerUseSkillSetupPanel', () => ({
  ComputerUseSkillSetupPanel: () => null
}))

const initialState = useAppStore.getState()
const originalApi = window.api
const name = 'knotport-computer-use'
const confirm = vi.fn()
const getStatus = vi.fn()
const openSetup = vi.fn()
const bundledPlan = vi.fn()
const bundledExecute = vi.fn()
const save = vi.fn(async (patch: Partial<GlobalSettings>) => {
  useAppStore.setState((s) => ({ settings: { ...s.settings!, ...patch } }))
})
const missing: ComputerUsePermissionStatusResult = {
  platform: 'darwin',
  helperAppPath: '/test/helper.app',
  helperUnavailableReason: null,
  permissions: [
    { id: 'accessibility', status: 'not-granted' },
    { id: 'screenshots', status: 'granted' }
  ]
}
const startup = () => ({
  settings: useAppStore.getState().settings!,
  save,
  signal: new AbortController().signal
})
const renderStartup = () =>
  render(
    <StrictMode>
      <ConfirmationDialogContext.Provider value={confirm}>
        <ComputerUseStartup />
      </ConfirmationDialogContext.Provider>
    </StrictMode>
  )

beforeEach(() => {
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  confirm.mockResolvedValue(false)
  getStatus.mockResolvedValue(missing)
  bundledPlan.mockResolvedValue({
    planDigest: 'digest',
    skills: [{ name, ops: [{ kind: 'write', observed: { kind: 'absent' }, cleanup: [] }] }]
  })
  bundledExecute.mockResolvedValue({
    scope: 'global',
    skills: [
      {
        name,
        status: 'ran',
        ops: [{ kind: 'write', status: 'done', agents: [], path: '/test/skill' }]
      }
    ]
  })
  window.api = {
    ...originalApi,
    platform: { get: vi.fn().mockReturnValue({ platform: 'darwin' }) },
    skills: { ...originalApi?.skills, bundledPlan, bundledExecute },
    computerUsePermissions: { getStatus, openSetup, reset: vi.fn() }
  }
  useAppStore.setState({
    persistedUIReady: true,
    workspaceSessionReady: true,
    activeModal: 'none',
    settings: getDefaultSettings('/test'),
    updateSettingsOrThrow: save,
    updateSettings: save,
    knotportProfileAuthStatus: {
      activeProfileId: 'test',
      configured: false,
      state: 'local',
      persistence: 'none'
    }
  })
})

afterEach(() => {
  cleanup()
  window.api = originalApi
  useAppStore.setState(initialState, true)
  vi.restoreAllMocks()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

it('enables Computer Use and installs the bundled skill once on a fresh interactive desktop', async () => {
  expect(startup().settings.agentComputerUseEnabled).toBe(true)
  vi.stubGlobal('navigator', { webdriver: false })
  const first = renderStartup()
  await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1))
  expect(bundledPlan).toHaveBeenCalledExactlyOnceWith({ names: [name] })
  expect(bundledExecute).toHaveBeenCalledExactlyOnceWith({
    planDigest: 'digest',
    request: { names: [name] }
  })
  expect(startup().settings.computerUseSkillInitialized).toBe(true)
  expect(startup().settings.computerUsePermissionPromptHandled).toBe(true)
  expect(openSetup).not.toHaveBeenCalled()
  first.unmount()
  renderStartup()
  fireEvent.focus(window)
  await Promise.resolve()
  expect(confirm).toHaveBeenCalledTimes(1)
  expect(getStatus).toHaveBeenCalledTimes(1)
  expect(bundledPlan).toHaveBeenCalledTimes(1)
})

it('does nothing in an automated renderer', async () => {
  vi.stubGlobal('navigator', { webdriver: true })
  renderStartup()
  await Promise.resolve()
  expect(bundledPlan).not.toHaveBeenCalled()
  expect(getStatus).not.toHaveBeenCalled()
  expect(confirm).not.toHaveBeenCalled()
})

it('explains both permissions and opens setup only after an explicit review click', async () => {
  getStatus.mockResolvedValue({
    ...missing,
    permissions: [
      { id: 'accessibility', status: 'granted' },
      { id: 'screenshots', status: 'not-granted' }
    ]
  })
  confirm.mockImplementationOnce(async () => {
    expect(startup().settings.computerUsePermissionPromptHandled).toBe(true)
    expect(openSetup).not.toHaveBeenCalled()
    return true
  })
  await offerComputerUsePermissions(startup(), confirm)
  expect(confirm).toHaveBeenCalledWith(
    expect.objectContaining({
      description: expect.stringMatching(
        /Accessibility and Screen Recording for Computer Use \(CUA\).*inspect and operate local desktop apps on your behalf/
      ),
      confirmLabel: 'Review permissions',
      cancelLabel: 'Not now',
      initialFocus: 'cancel'
    })
  )
  expect(openSetup).toHaveBeenCalledTimes(1)
  await offerComputerUsePermissions(startup(), confirm)
  expect(openSetup).toHaveBeenCalledTimes(1)
})

it.each([
  { sessionLocked: true },
  { helperUnavailableReason: 'Unavailable' },
  { platform: 'linux' },
  { permissions: missing.permissions.map((p) => ({ ...p, status: 'granted' })) }
])('skips unneeded or unreliable permission offers %o', async (patch) => {
  getStatus.mockResolvedValue({ ...missing, ...patch })
  await offerComputerUsePermissions(startup(), confirm)
  expect(confirm).not.toHaveBeenCalled()
  expect(openSetup).not.toHaveBeenCalled()
})

it('does not show a prompt unless its dismissal can be persisted', async () => {
  save.mockRejectedValueOnce(new Error('unwritable'))
  await expect(offerComputerUsePermissions(startup(), confirm)).rejects.toThrow('unwritable')
  expect(confirm).not.toHaveBeenCalled()
})

it('does not overwrite edited skills or attempt a repair', async () => {
  bundledPlan.mockResolvedValueOnce({
    skills: [
      {
        name,
        ops: [{ kind: 'leave', reason: 'edited', observed: { kind: 'folder' }, cleanup: [] }]
      }
    ]
  })
  await initializeComputerUseSkill(startup(), { kind: 'local' })
  expect(bundledExecute).not.toHaveBeenCalled()
  expect(save).not.toHaveBeenCalled()
})

it('ships the macOS Screen Recording name in the English runtime catalog and Settings', () => {
  const key = 'auto.components.settings.ComputerUsePane.07bbe4c4cb'
  expect(i18n.t(key, { lng: 'en' })).toBe('Screen Recording')
  render(<ComputerUsePane />)
  expect(screen.getByText('Screen Recording')).toBeTruthy()
})

it('explains Computer Use in Settings and honors the off switch on later launches', async () => {
  render(<ComputerUsePane />)
  expect(screen.getByText(/Accessibility and Screen Recording for Computer Use/)).toBeTruthy()
  const toggle = screen.getByRole('switch', { name: 'Enable Computer Use' })
  expect(toggle.getAttribute('aria-checked')).toBe('true')
  fireEvent.click(toggle)
  expect(save).toHaveBeenCalledWith({ agentComputerUseEnabled: false })
  getStatus.mockClear()
  await initializeComputerUseSkill(startup(), { kind: 'local' })
  await offerComputerUsePermissions(startup(), confirm)
  expect(getStatus).not.toHaveBeenCalled()
  expect(bundledPlan).not.toHaveBeenCalled()
})

it.each(['Not now', 'Escape'])(
  'remembers dismissal via %s rather than opening native setup',
  async (action) => {
    vi.stubGlobal('navigator', { webdriver: false })
    const view = render(
      <ConfirmationDialogProvider>
        <ComputerUseStartup />
      </ConfirmationDialogProvider>
    )
    const cancel = await screen.findByRole('button', { name: 'Not now' })
    expect(screen.getByRole('dialog').textContent).toContain(
      'Screen Recording lets them see app windows'
    )
    if (action === 'Escape') {
      fireEvent.keyDown(cancel, { key: 'Escape' })
    } else {
      fireEvent.click(cancel)
    }
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    view.unmount()
    renderStartup()
    await Promise.resolve()
    expect(getStatus).toHaveBeenCalledTimes(1)
    expect(openSetup).not.toHaveBeenCalled()
  }
)

it('waits for foreground focus and skips macOS permissions on Windows', async () => {
  vi.stubGlobal('navigator', { webdriver: false })
  vi.mocked(window.api.platform.get).mockReturnValue({
    ...window.api.platform.get(),
    platform: 'win32'
  })
  vi.mocked(document.hasFocus).mockReturnValue(false)
  renderStartup()
  await Promise.resolve()
  expect(bundledPlan).not.toHaveBeenCalled()
  vi.mocked(document.hasFocus).mockReturnValue(true)
  fireEvent.focus(window)
  await waitFor(() => expect(save).toHaveBeenCalledWith({ computerUseSkillInitialized: true }))
  expect(getStatus).not.toHaveBeenCalled()
})

it('honors team restrictions before installing or checking permissions', async () => {
  vi.stubGlobal('navigator', { webdriver: false })
  useAppStore.setState({
    knotportProfileAuthStatus: {
      activeProfileId: 'team',
      configured: true,
      state: 'connected',
      persistence: 'memory-only',
      cloud: {
        cloudProfileId: 'cloud',
        userId: 'user',
        email: 'user@example.invalid',
        linkedAt: 1
      },
      capabilities: {
        flags: { team_settings: true, 'desktop.computerUse': false },
        refreshedAt: 1,
        teamPolicy: { orgIds: ['org'] }
      }
    }
  })
  renderStartup()
  await Promise.resolve()
  expect(bundledPlan).not.toHaveBeenCalled()
  expect(getStatus).not.toHaveBeenCalled()
})
