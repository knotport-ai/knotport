import type { DesktopCore } from './desktop-core'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import type { Store } from '../persistence/loading-store/store'
import type { WorkspaceCleanupRunner } from '../workspaces/cleanup/workspace-cleanup-runner'
import { registerWorkspaceCleanupRunnerLoader } from '../workspaces/cleanup/workspace-cleanup-runner-registry'
import { worktreeRemovalLifetime } from '../workspaces/removal/worktree-removal-lifetime'
import { sweepLeftoverWorktreeTrash } from '../workspaces/removal/worktree-trash-sweep'
import { wslHostsServing } from '../wsl/host-lifecycle/wsl-host-gate'

// Headless serve has no first window; timer fallback must still sweep trash.
export const WORKTREE_TRASH_SWEEP_FALLBACK_MS = 15_000

export function registerDeferredDesktopCoreServices(
  _core: DesktopCore,
  runtime: KnotportRuntimeService,
  store: Store,
  isQuitting: () => boolean,
  providerMaintenanceReady: Promise<void>
): void {
  let cleanupRunnerPromise: Promise<WorkspaceCleanupRunner | null> | null = null
  const ensureCleanupRunner = () =>
    (cleanupRunnerPromise ??= import('../workspaces/cleanup/workspace-cleanup-runner-startup').then(
      ({ startWorkspaceCleanupRunner }) => startWorkspaceCleanupRunner(runtime, store)
    ))
  registerWorkspaceCleanupRunnerLoader(runtime, ensureCleanupRunner)

  void providerMaintenanceReady.then(async () => {
    if (isQuitting()) {
      return
    }
    const [{ scheduleStalePluginGitTempSweep }] = await Promise.all([
      import('../plugins/installation/plugin-git-temp-sweep'),
      ensureCleanupRunner().catch((error: unknown) =>
        console.warn('[workspace-cleanup] deferred startup failed:', error)
      )
    ])
    if (!isQuitting()) {
      scheduleStalePluginGitTempSweep()
    }
  })
}

export function scheduleDeferredMaintenance(
  runtime: KnotportRuntimeService,
  store: Store,
  deps: {
    paths: { userData: string; home: string }
    native: { afterFirstWindowShown(task: () => void, fallbackMs: number): void }
  },
  releaseProviderMaintenance: () => void
): void {
  const { paths, native } = deps
  const afterFirstWindow = (task: () => void): void =>
    native.afterFirstWindowShown(task, WORKTREE_TRASH_SWEEP_FALLBACK_MS)
  // Finish recorded deletes and old trash left across crashes; defer disk sweeps so they do not compete with first paint/catalog hydration.
  afterFirstWindow(() => {
    releaseProviderMaintenance()
    sweepLeftoverWorktreeTrash(store)
    worktreeRemovalLifetime.resume(() => runtime.finishInterruptedWorktreeRemovals())
  })
  // Defer noncritical plugin-file refresh past first paint.
  afterFirstWindow(() => {
    void import('../opencode/status-hooks/opencode-status-plugin-startup-refresh')
      .then(({ refreshInstalledOpenCodeStatusPlugins }) =>
        refreshInstalledOpenCodeStatusPlugins(store.getSettings())
      )
      .catch((error) => console.warn('[opencode] Failed to refresh status plugins:', error))
  })
  if (process.platform === 'win32') {
    afterFirstWindow(() => {
      void import('../telemetry/wsl-usage-reporter')
        .then(({ WslUsageReporter }) => new WslUsageReporter(store, paths.userData).start())
        .catch((error) => console.warn('[telemetry] Failed to start WSL usage reporter:', error))
    })
  }
  // Suspended permission probes left by older builds hold LaunchServices slots until every app launch hangs.
  if (process.platform === 'darwin') {
    afterFirstWindow(() => {
      void import('../computer/macos-permissions/macos-permission-status-leftover-reap')
        .then(({ reapLeftoverMacOSPermissionStatusHelpers }) =>
          reapLeftoverMacOSPermissionStatusHelpers()
        )
        .catch((error) => console.warn('[permissions] Failed to reap leftover helpers:', error))
    })
  }
  // Jira left core: drop its saved credentials and Knotport's untouched Jira skill copies.
  afterFirstWindow(() => {
    void import('../startup/retired-jira-host-data')
      .then(({ removeRetiredJiraHostData }) =>
        removeRetiredJiraHostData({ homeDirectory: paths.home })
      )
      .catch((error) => console.warn('[jira-removal] Failed to remove retired Jira data:', error))
  })
  afterFirstWindow(() => {
    void import('../knotportd/artifact-slots/knotportd-artifact-cache-retention')
      .then(({ pruneDesktopKnotportdArtifactCache }) =>
        pruneDesktopKnotportdArtifactCache(paths.userData)
      )
      .catch((error) => {
        console.warn('[knotportd-artifacts] Failed to bound the slot cache:', error)
      })
  })
  // The startup pass ran before browser sessions and any window existed, so `browser-cookies` paused.
  if (wslHostsServing()) {
    afterFirstWindow(() => {
      void import('../persistence/moving-wsl-projects/desktop-state/wsl-move-desktop-rewrite')
        .then(({ runGatedWslMoveDesktopRewritePass }) =>
          runGatedWslMoveDesktopRewritePass({ userDataPath: paths.userData })
        )
        .catch((error) => console.warn('[wsl-move] Failed to run deferred desktop rewrite:', error))
    })
  }
}
