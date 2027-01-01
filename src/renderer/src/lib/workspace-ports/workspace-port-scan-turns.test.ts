// A host's ports on screen come from the latest scan started: a slow earlier scan, or one a later
// background poll overtook, lands without replacing them.
import { expect, it, vi } from 'vitest'
import type { WorkspacePortScanResult } from '../../../../shared/workspace/ports/workspace-ports'
import type * as Actions from './workspace-port-actions'

const scans = vi.hoisted((): ((scan: WorkspacePortScanResult) => void)[] => [])
vi.mock('./workspace-port-actions', async (original) => ({
  ...(await original<typeof Actions>()),
  scanWorkspacePortsForTarget: () =>
    new Promise<WorkspacePortScanResult>((resolve) => {
      scans.push(resolve)
    })
}))

import { refreshWorkspacePortScanForTarget } from './workspace-port-scan-refresh'
import { startWorkspacePortScanTurn } from './workspace-port-scan-turns'
import { workspacePortScanKeyForTarget } from './workspace-port-actions'

const target = { kind: 'local' } as const
const scan = (port: number): WorkspacePortScanResult => ({
  platform: 'darwin',
  scannedAt: port,
  ports: [
    {
      kind: 'external',
      id: `p${port}`,
      bindHost: '127.0.0.1',
      connectHost: 'localhost',
      port,
      protocol: 'http'
    }
  ]
})

function publisher(): {
  shown: () => number[]
  args: Parameters<typeof refreshWorkspacePortScanForTarget>[0]
} {
  let byKey: Record<string, WorkspacePortScanResult> = {}
  return {
    shown: () => Object.values(byKey).flatMap((entry) => entry.ports.map((port) => port.port)),
    args: {
      runtimeTarget: target,
      getWorkspacePortScansByKey: () => byKey,
      replaceWorkspacePortScans: (next) => {
        byKey = next
      }
    }
  }
}

it('keeps the later scan’s ports when an earlier one lands after it', async () => {
  scans.length = 0
  const { shown, args } = publisher()
  const first = refreshWorkspacePortScanForTarget(args)
  const second = refreshWorkspacePortScanForTarget(args)
  scans[1](scan(5174))
  await second
  scans[0](scan(3000))
  await first
  expect(shown()).toEqual([5174])
})

it('keeps a later poll’s ports when a refresh started before it lands after', async () => {
  scans.length = 0
  const { shown, args } = publisher()
  const refresh = refreshWorkspacePortScanForTarget(args)
  // The background poll starts its own scan of the host and publishes it.
  startWorkspacePortScanTurn(workspacePortScanKeyForTarget(target))
  args.replaceWorkspacePortScans({ [workspacePortScanKeyForTarget(target)]: scan(8080) }, null)
  scans[0](scan(3000))
  await refresh
  expect(shown()).toEqual([8080])
})
