import type { PreloadApi } from '../../../../../preload/api-types'
import type {
  WorkspacePortKillResult,
  WorkspacePortPageProbeResult,
  WorkspacePortScanResult
} from '../../../../../shared/workspace/ports/workspace-ports'
import { callRuntimeResult } from '../../runtime/client/web-runtime-calls'
import { whenLocalDesktop } from '../local-desktop/tauri-local-desktop'
import { getBrowserPlatform, noopUnsubscribe } from '../web-storage'

type WorkspacePortsApi = PreloadApi['workspacePorts']

// Why: browser-local workspaces have no host process to inspect; return capability state instead of the generic undefined fallback.
const remoteWorkspacePorts: WorkspacePortsApi = {
  scan: () =>
    Promise.resolve({
      platform: getBrowserPlatform(),
      scannedAt: Date.now(),
      ports: [],
      unavailableReason: 'Workspace port scanning is unavailable for browser-local workspaces.'
    }),
  kill: () =>
    Promise.resolve({
      ok: false,
      reason: 'Workspace port management is unavailable for browser-local workspaces.'
    }),
  probePage: () => Promise.resolve({ kind: 'not-page' }),
  onAdvertisedUrlChanged: () => noopUnsubscribe
}

// The Tauri shell's knotportd is this Mac, so it scans and kills the same processes Electron's main does.
const localWorkspacePorts: WorkspacePortsApi = {
  scan: (args) => callRuntimeResult<WorkspacePortScanResult>('workspacePorts.scan', args ?? {}),
  kill: (args) => callRuntimeResult<WorkspacePortKillResult>('workspacePorts.kill', args),
  probePage: (args) =>
    callRuntimeResult<WorkspacePortPageProbeResult>('workspacePorts.probePage', args).catch(
      () => ({ kind: 'not-page' }) as const
    ),
  onAdvertisedUrlChanged: () => noopUnsubscribe
}

export function createWebWorkspacePortsApi(): Partial<PreloadApi> {
  return {
    workspacePorts: {
      scan: whenLocalDesktop(localWorkspacePorts.scan, remoteWorkspacePorts.scan),
      kill: whenLocalDesktop(localWorkspacePorts.kill, remoteWorkspacePorts.kill),
      probePage: whenLocalDesktop(localWorkspacePorts.probePage, remoteWorkspacePorts.probePage),
      onAdvertisedUrlChanged: remoteWorkspacePorts.onAdvertisedUrlChanged
    }
  }
}
