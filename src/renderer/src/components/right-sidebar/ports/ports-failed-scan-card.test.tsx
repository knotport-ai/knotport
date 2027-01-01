// @vitest-environment happy-dom
// While a failed scan's card offers Try again, it is the one way to scan again: Refresh Ports steps aside
// in its place, in both panels. A refused retry says its own reason on that card, once, with no toast.
// When Refresh Ports is the only way to scan, a refused press still says so.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type {
  WorkspacePort,
  WorkspacePortScanResult
} from '../../../../../shared/workspace/ports/workspace-ports'

vi.mock('@/store/workspaces/selection/use-selected-worktree', () => ({
  useActiveWorktree: () => ({ id: 'wt-1', repoId: 'repo-1', path: '/repo' })
}))
vi.mock('@/runtime/rpc/compatibility/use-runtime-environment-capability', () => ({
  useRuntimeEnvironmentCapability: () => false
}))
const hostScans = vi.hoisted(() =>
  vi.fn(async () => {
    throw new Error('ssh: refused')
  })
)
vi.mock('@/runtime/rpc/calls/host-route-call', () => ({ callHostRoute: hostScans }))

import { workspacePortRuntimeTargetKey } from '@/lib/workspace-ports/workspace-port-actions'
import { HostScopedPortsPanel } from './host-scoped-ports-panel'
import { LocalWorkspacePortsPanel } from './local-workspace-ports-panel'

const target: RuntimeClientTarget = { kind: 'local' }
const FAILED = /Couldn’t scan ports on/
const GOOD_ROW: WorkspacePort = {
  id: 'p-5173',
  kind: 'workspace',
  owner: {
    worktreeId: 'wt-1',
    repoId: 'repo-1',
    displayName: 'repo',
    path: '/repo',
    confidence: 'cwd'
  },
  bindHost: '127.0.0.1',
  connectHost: 'localhost',
  port: 5173,
  protocol: 'http',
  processName: 'vite'
}

function showLocalScan(scan: WorkspacePortScanResult, refused: string): ReturnType<typeof vi.fn> {
  const scanPorts = vi.fn(async () => {
    throw new Error(refused)
  })
  Reflect.set(window, 'api', { runtimeEnvironments: {}, workspacePorts: { scan: scanPorts } })
  useAppStore.setState({
    workspacePortScanRefreshing: false,
    workspacePortScansByKey: { [`${workspacePortRuntimeTargetKey(target)}:all`]: scan }
  })
  render(
    <TooltipProvider>
      <LocalWorkspacePortsPanel isVisible runtimeTarget={target} />
    </TooltipProvider>
  )
  return scanPorts
}

function openDetails(): string {
  const toggle = screen.getByRole('button', { name: 'Details' })
  if (toggle.getAttribute('aria-expanded') !== 'true') {
    fireEvent.click(toggle)
  }
  return document.body.textContent ?? ''
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

it('offers one way to scan again on this computer, and a refused retry says its own reason once', async () => {
  const toastError = vi.spyOn(toast, 'error').mockImplementation(() => '')
  const scanPorts = showLocalScan(
    { platform: 'darwin', scannedAt: 1, ports: [GOOD_ROW], unavailableReason: 'request timed out' },
    'network unavailable'
  )
  expect(screen.getByText(FAILED)).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Refresh Ports' })).toBeNull()
  expect(screen.getAllByRole('button', { name: 'Try again' })).toHaveLength(1)
  expect(openDetails()).toContain('request timed out')

  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  })
  expect(scanPorts).toHaveBeenCalledTimes(1)
  expect(toastError).not.toHaveBeenCalled()
  expect(screen.getAllByText(FAILED)).toHaveLength(1)
  const shown = openDetails()
  expect(shown).toContain('network unavailable')
  expect(shown).not.toContain('request timed out')
  expect(screen.getAllByText(/5173/).length).toBeGreaterThan(0)
})

it('says a refused Refresh Ports when it is the only way to scan', async () => {
  const toastError = vi.spyOn(toast, 'error').mockImplementation(() => '')
  const scanPorts = showLocalScan(
    {
      platform: 'darwin',
      scannedAt: 1,
      ports: [],
      unavailableReason: 'update needed',
      unsupportedCode: 'server-update-required'
    },
    'network unavailable'
  )
  expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()

  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Refresh Ports' }))
  })
  expect(scanPorts).toHaveBeenCalledTimes(1)
  expect(toastError).toHaveBeenCalledTimes(1)
})

it('offers one way to scan again on a host whose scan failed', async () => {
  const host = {
    route: { target, at: 'ssh:box' as const },
    executionHostId: 'ssh:box',
    worktreeId: 'wt-1'
  }
  render(
    <TooltipProvider>
      <HostScopedPortsPanel host={host} isVisible />
    </TooltipProvider>
  )
  expect(await screen.findByText(FAILED)).toBeTruthy()
  expect(hostScans).toHaveBeenCalledTimes(1)
  expect(screen.queryByRole('button', { name: 'Refresh Ports' })).toBeNull()
  expect(screen.getAllByRole('button', { name: 'Try again' })).toHaveLength(1)

  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  })
  expect(hostScans).toHaveBeenCalledTimes(2)
  expect(hostScans).toHaveBeenLastCalledWith(
    host.route,
    'workspacePorts.scanHost',
    expect.anything(),
    expect.anything()
  )
  expect(screen.getAllByText(FAILED)).toHaveLength(1)
})
