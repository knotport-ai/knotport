// @vitest-environment happy-dom
// The active workspace's ports say none only from a scan's answer: before the first scan starts, and
// while it runs, the section says it scans.
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'

vi.mock('@/store/workspaces/selection/use-selected-worktree', () => ({
  useActiveWorktree: () => ({ id: 'wt-1', repoId: 'repo-1', path: '/repo' })
}))
// The first scan is asked for and never answers here: the test publishes its answer itself.
const scanFirstView = vi.hoisted(() => vi.fn())
vi.mock('@/lib/workspace-ports/use-quiet-port-scan', () => ({
  useQuietPortScan: () => ({ pending: false, scan: scanFirstView })
}))
vi.mock('@/runtime/rpc/compatibility/use-runtime-environment-capability', () => ({
  useRuntimeEnvironmentCapability: () => false
}))

import { workspacePortRuntimeTargetKey } from '@/lib/workspace-ports/workspace-port-actions'
import { LocalWorkspacePortsPanel } from './local-workspace-ports-panel'

const target: RuntimeClientTarget = { kind: 'local' }

afterEach(cleanup)

it('scans, and says no ports only once a scan answered none', () => {
  Reflect.set(window, 'api', { runtimeEnvironments: {} })
  useAppStore.setState({ workspacePortScansByKey: {}, workspacePortScanRefreshing: false })
  render(
    <TooltipProvider>
      <LocalWorkspacePortsPanel isVisible runtimeTarget={target} />
    </TooltipProvider>
  )
  expect(scanFirstView).toHaveBeenCalledTimes(1)
  expect(screen.queryByText('No ports detected')).toBeNull()
  expect(screen.getByText('Scanning...')).toBeTruthy()
  act(() => {
    useAppStore.setState({
      workspacePortScansByKey: {
        [`${workspacePortRuntimeTargetKey(target)}:all`]: {
          platform: 'darwin',
          scannedAt: 1,
          ports: []
        }
      }
    })
  })
  expect(screen.getByText('No ports detected')).toBeTruthy()
  expect(screen.queryByText('Scanning...')).toBeNull()
})
