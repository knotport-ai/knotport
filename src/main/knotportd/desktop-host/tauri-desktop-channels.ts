// Store-backed window.api channels for the local Tauri window, registered lazily: each Electron
// handler module loads on the first call to one of its channels.
import type { Store } from '../../persistence/loading-store/store'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import type { DesktopIpcHost } from './desktop-ipc-host'
import { registerDesktopSpeechChannels } from './knotportd-desktop-speech'

const DIAGNOSTICS_CHANNELS = [
  'diagnostics:getStatus',
  'diagnostics:collectBundle',
  'diagnostics:uploadBundle',
  'diagnostics:openBundlePreview',
  'diagnostics:discardBundlePreview',
  'diagnostics:deleteBundle',
  'diagnostics:recordTraceSpan'
] as const

const DEVELOPER_PERMISSION_CHANNELS = [
  'developerPermissions:getStatus',
  'developerPermissions:request',
  'developerPermissions:openSettings',
  'developerPermissions:testLocalNetworkConnection'
] as const

export async function registerTauriDesktopStoreChannels(
  host: DesktopIpcHost,
  store: Store,
  runtime: KnotportRuntimeService
): Promise<void> {
  registerDesktopSpeechChannels(host, store)
  const { registerLazySkillsHandlers, registerLazySkillDeleteIpcHandlers } =
    await import('../../ipc/skills/lazy-skills-handlers')
  registerLazySkillsHandlers(store, runtime)
  registerLazySkillDeleteIpcHandlers(store, runtime)
  host.handleLazy(['bitbucket:connect', 'bitbucket:disconnect', 'bitbucket:status'], async (ipc) =>
    (await import('../../ipc/source-control/bitbucket')).registerBitbucketHandlers(ipc)
  )
  host.handleLazy(['feedback:submit'], async (ipc) =>
    (await import('../../ipc/feedback/feedback')).registerFeedbackHandlers(ipc)
  )
  host.handleLazy(['pet:import', 'pet:importPetBundle', 'pet:read', 'pet:delete'], async (ipc) =>
    (await import('../../ipc/pets/pet')).registerPetHandlers(ipc)
  )
  host.handleLazy(DIAGNOSTICS_CHANNELS, async (ipc) =>
    (await import('../../ipc/diagnostics')).registerDiagnosticsHandlers(ipc)
  )
  host.handleLazy(['diagnostics:readFrameWindowState'], async (ipc) =>
    (await import('../../ipc/frame-window-state')).registerFrameWindowStateHandler(ipc)
  )
  host.handleLazy(DEVELOPER_PERMISSION_CHANNELS, async (ipc) =>
    (
      await import('../../ipc/developer-permissions/developer-permissions')
    ).registerDeveloperPermissionHandlers(ipc)
  )
  await registerTauriDesktopEagerChannels(host, store, runtime)
}

/** Small handler modules that register their channels directly. */
async function registerTauriDesktopEagerChannels(
  host: DesktopIpcHost,
  store: Store,
  runtime: KnotportRuntimeService
): Promise<void> {
  const [
    { registerLocalProfileCardHandlers },
    { registerTerminalPreviewHandlers },
    { registerWorkspaceSpaceHandlers },
    { registerLazyCrashReportingHandlers },
    { CrashReportStore }
  ] = await Promise.all([
    import('../../ipc/profiles/local-profile-card-handlers'),
    import('../../ipc/terminal-views/terminal-preview'),
    import('../../ipc/workspace-space/workspace-space'),
    import('../../ipc/crash-reporting/lazy-crash-reporting-handlers'),
    import('../../crash-reporting/reports/crash-report-store')
  ])
  registerLocalProfileCardHandlers(store, host)
  registerTerminalPreviewHandlers(runtime, host)
  registerWorkspaceSpaceHandlers(store, host)
  registerLazyCrashReportingHandlers(CrashReportStore.fromUserData())
  const rateLimits = runtime.getUsageRateLimits?.()
  if (rateLimits) {
    const [opencodeGo, minimax, zcodePlan, deepseek] = await Promise.all([
      import('../../ipc/accounts/opencode-go-credentials'),
      import('../../ipc/accounts/minimax-credentials'),
      import('../../ipc/accounts/zcode-plan-credentials'),
      import('../../ipc/accounts/deepseek-credentials')
    ])
    opencodeGo.registerOpenCodeGoCredentialsHandlers(rateLimits, host)
    minimax.registerMiniMaxCredentialsHandlers(rateLimits, host)
    zcodePlan.registerZcodePlanCredentialsHandlers(rateLimits, host)
    deepseek.registerDeepSeekCredentialsHandlers(rateLimits, host)
  }
}
