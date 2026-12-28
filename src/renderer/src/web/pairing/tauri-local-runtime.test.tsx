// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { WebRoot } from '../main'
import {
  clearStoredWebRuntimeEnvironment,
  readStoredWebRuntimeEnvironment
} from './web-runtime-environment'
import { webRuntimeState } from '../runtime/client/web-runtime-session'

function encodePairingUrl(offer: {
  v: 2
  endpoint: string
  deviceToken: string
  publicKeyB64: string
  pairedDeviceId: string
  scope: 'runtime'
}): string {
  const code = Buffer.from(JSON.stringify(offer), 'utf-8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
  return `knotport://pair?code=${code}`
}

function FakeWorkspaceShell(): React.JSX.Element {
  const env = readStoredWebRuntimeEnvironment()
  return (
    <div data-testid="fake-workspace-shell">
      Workspace ready: {env?.name} ({env?.endpoints[0]?.endpoint})
    </div>
  )
}

describe('Tauri local desktop runtime auto-connect', () => {
  beforeEach(() => {
    clearStoredWebRuntimeEnvironment()
    webRuntimeState.activeEnvironment = null
    Reflect.deleteProperty(window, '__KNOTPORT_TAURI__')
    Reflect.deleteProperty(window, '__TAURI__')
  })

  afterEach(() => {
    cleanup()
    clearStoredWebRuntimeEnvironment()
    webRuntimeState.activeEnvironment = null
    Reflect.deleteProperty(window, '__KNOTPORT_TAURI__')
    Reflect.deleteProperty(window, '__TAURI__')
    vi.restoreAllMocks()
  })

  it('auto-connects via local_runtime_bootstrap and never renders WebConnect when __KNOTPORT_TAURI__ is present', async () => {
    const pairingUrl = encodePairingUrl({
      v: 2,
      endpoint: 'ws://127.0.0.1:54321',
      deviceToken: 'local-ephemeral-token',
      publicKeyB64: 'YWJjZGVm',
      pairedDeviceId: 'dev-local-tauri',
      scope: 'runtime'
    })
    const invoke = vi.fn().mockResolvedValue({
      status: 'ready',
      mode: 'local-desktop',
      hostName: 'Local Mac',
      wsUrl: 'ws://127.0.0.1:54321',
      httpUrl: 'http://127.0.0.1:54321',
      authToken: 'local-ephemeral-token',
      pairingUrl,
      publicKeyB64: 'YWJjZGVm',
      pairedDeviceId: 'dev-local-tauri',
      runtimeId: 'rt-local-1',
      pid: 9999,
      error: null
    })

    Reflect.set(window, '__KNOTPORT_TAURI__', {
      version: '2',
      shell: 'tauri-v2',
      browserBackend: 'external-chromium',
      overlayTitlebar: true,
      localRuntime: { mode: 'local-desktop', hostName: 'Local Mac', enabled: true }
    })
    Reflect.set(window, '__TAURI__', { core: { invoke, Channel: class {} } })

    render(<WebRoot shellComponent={FakeWorkspaceShell} />)

    expect(screen.queryByText(/Connect to Knotport/i)).toBeNull()
    expect(screen.queryByText(/Paste a pairing URL/i)).toBeNull()

    await waitFor(() => {
      expect(screen.getByTestId('fake-workspace-shell')).toBeTruthy()
    })

    expect(invoke).toHaveBeenCalledWith('local_runtime_bootstrap')
    expect(screen.getByTestId('fake-workspace-shell').textContent).toContain('Local Mac')
    expect(screen.getByTestId('fake-workspace-shell').textContent).toContain('ws://127.0.0.1:54321')
    expect(screen.queryByText(/Connect to Knotport/i)).toBeNull()
    // Ephemeral loopback credentials stay in memory only, never persisted to localStorage.
    expect(window.localStorage.getItem('knotport.web.runtimeEnvironment.v1')).toBeNull()
    expect(readStoredWebRuntimeEnvironment()?.sessionOnly).toBe(true)
  })

  it('shows local diagnostic error with Retry instead of WebConnect when local runtime fails, and recovers on Retry', async () => {
    const pairingUrl = encodePairingUrl({
      v: 2,
      endpoint: 'ws://127.0.0.1:55555',
      deviceToken: 'retry-token',
      publicKeyB64: 'YWJjZGVm',
      pairedDeviceId: 'dev-local-retry',
      scope: 'runtime'
    })
    const invoke = vi.fn().mockImplementation((cmd: string) => {
      if (cmd === 'local_runtime_bootstrap') {
        return Promise.resolve({
          status: 'error',
          mode: 'local-desktop',
          hostName: 'Local Mac',
          error: 'Node.js 24 or newer was not found.'
        })
      }
      if (cmd === 'local_runtime_restart') {
        return Promise.resolve({
          status: 'ready',
          mode: 'local-desktop',
          hostName: 'Local Mac',
          wsUrl: 'ws://127.0.0.1:55555',
          httpUrl: 'http://127.0.0.1:55555',
          authToken: 'retry-token',
          pairingUrl,
          publicKeyB64: 'YWJjZGVm',
          pairedDeviceId: 'dev-local-retry',
          runtimeId: 'rt-local-2',
          error: null
        })
      }
      return Promise.reject(new Error(`Unexpected command: ${cmd}`))
    })

    Reflect.set(window, '__KNOTPORT_TAURI__', {
      version: '2',
      shell: 'tauri-v2',
      browserBackend: 'external-chromium',
      localRuntime: { mode: 'local-desktop', hostName: 'Local Mac', enabled: true }
    })
    Reflect.set(window, '__TAURI__', { core: { invoke, Channel: class {} } })

    render(<WebRoot shellComponent={FakeWorkspaceShell} />)

    await waitFor(() => {
      expect(screen.getByText('Couldn’t start Knotport')).toBeTruthy()
    })
    // Uncoded errors from the external Tauri shell show curated generic copy and keep raw text in Details.
    expect(screen.getByText('Knotport could not start its local desktop backend.')).toBeTruthy()
    expect(screen.queryByText('Node.js 24 or newer was not found.')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Details' }))
    expect(screen.getByText('Node.js 24 or newer was not found.')).toBeTruthy()
    expect(screen.queryByText(/Connect to Knotport/i)).toBeNull()
    expect(screen.queryByText(/Paste a pairing URL/i)).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))

    await waitFor(() => {
      expect(screen.getByTestId('fake-workspace-shell')).toBeTruthy()
    })
    expect(invoke).toHaveBeenCalledWith('local_runtime_restart')
  })

  it('keeps unknown raw Tauri start errors behind Details', async () => {
    const invoke = vi.fn().mockResolvedValue({
      status: 'error',
      mode: 'local-desktop',
      hostName: 'Local Mac',
      error: 'Error: unexpected launcher crash at src/boot.rs:42'
    })

    Reflect.set(window, '__KNOTPORT_TAURI__', {
      version: '2',
      shell: 'tauri-v2',
      browserBackend: 'external-chromium',
      localRuntime: { mode: 'local-desktop', hostName: 'Local Mac', enabled: true }
    })
    Reflect.set(window, '__TAURI__', { core: { invoke, Channel: class {} } })

    render(<WebRoot shellComponent={FakeWorkspaceShell} />)

    await waitFor(() => {
      expect(screen.getByText('Couldn’t start Knotport')).toBeTruthy()
    })
    expect(screen.queryByText(/unexpected launcher crash/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Details' }))
    expect(screen.getByText(/unexpected launcher crash/)).toBeTruthy()
  })

  it('shows translated curated copy without Details for structured Tauri bridge error codes', async () => {
    const invoke = vi.fn().mockResolvedValue({
      status: 'ready',
      mode: 'local-desktop',
      hostName: 'Local Mac',
      wsUrl: null,
      httpUrl: null,
      authToken: null,
      pairingUrl: null,
      publicKeyB64: null,
      error: null
    })

    Reflect.set(window, '__KNOTPORT_TAURI__', {
      version: '2',
      shell: 'tauri-v2',
      browserBackend: 'external-chromium',
      localRuntime: { mode: 'local-desktop', hostName: 'Local Mac', enabled: true }
    })
    Reflect.set(window, '__TAURI__', { core: { invoke, Channel: class {} } })

    render(<WebRoot shellComponent={FakeWorkspaceShell} />)

    await waitFor(() => {
      expect(screen.getByText('Couldn’t start Knotport')).toBeTruthy()
    })
    expect(
      screen.getByText('Local Knotport runtime reported ready without valid loopback credentials.')
    ).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Details' })).toBeNull()
  })

  it('keeps WebConnect unchanged in normal remote web browsers without __KNOTPORT_TAURI__', () => {
    render(<WebRoot shellComponent={FakeWorkspaceShell} />)

    expect(screen.getByText('Connect to Knotport')).toBeTruthy()
    expect(
      screen.getByText('Paste a pairing URL from a Knotport server that this browser can reach.')
    ).toBeTruthy()
  })
})
