import { knotportdDesktopHostHooks } from '../knotportd/desktop-host/desktop-host-hooks'
import type { BackendCoreHost } from './core-runtime'
import { dropUnhostedClientBrowserTabs } from '../runtime/browser/client-pages/client-hosted-browser-tab-records'
import type { KnotportdHandle } from '../knotportd/serve-startup/knotportd-start-contract'
import type { BackendCoreProfileShutdown } from './core-profile-shutdown'
import { prepareBackendDaemon } from './core-daemon-startup'
import { prepareWorktreeRemovalsForStore } from '../workspaces/removal/worktree-removal-records-load'
import { worktreeRemovalLifetime } from '../workspaces/removal/worktree-removal-lifetime'
import { sweepLeftoverWorktreeTrash } from '../workspaces/removal/worktree-trash-sweep'
import { getAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import {
  describeKnotportdBindExposure,
  resolveKnotportdBindHost
} from '../../shared/remote-runtime/knotportd-lifecycle/knotportd-bind-address'
import { stopKnotportdStructuredAgentSessions } from '../knotportd/host-lifecycle/knotportd-lifecycle'
import { startKnotportdAgentSessionRecordStoreOpen } from '../knotportd/host-lifecycle/knotportd-store-lifecycle'
import type { BackendServiceCleanup } from './service-composition'
import { bindKnotportdStopTerminalAdmission } from '../knotportd/host-lifecycle/managed-stop/knotportd-stop-terminal-admission'
import { beginKnotportdIdleExit } from '../knotportd/host-lifecycle/idle-exit/knotportd-managed-idle-exit-host'
import {
  knotportdSchedulersKeepHostBusy,
  startKnotportdSchedulers
} from '../knotportd/host-runtime/knotportd-schedulers'
import {
  changedAiVaultSearchSettings,
  type AiVaultSearchSettings
} from '../../shared/ai-vault/search/ai-vault-search-settings'
import { adoptWslHostLoginEnvironmentLogged } from '../knotportd/host-runtime/knotportd-wsl-host-login-environment'
import { createKnotportdStartupTiming } from '../knotportd/diagnostics/knotportd-startup-timing'
import { restoreKnotportdTerminalAuthority } from '../knotportd/host-runtime/knotportd-restored-terminal-authority'
import { installKnotportdFeatureReadiness } from '../runtime/rpc/startup/knotportd-readiness'
import { isAgentStatusHooksEnabled } from '../../shared/agent-hook-listener/configuration/agent-status-hooks-setting'
import {
  commitKnotportdCandidateWithHealth,
  knotportdCandidateUncommitted
} from '../knotportd/host-lifecycle/knotportd-supervisor-channel'
import { installKnotportdConnectorHost } from '../knotportd/knotportd-knotport-account'
import {
  attachKnotportdRuntimeServices,
  installKnotportdDaemonProviderRelayRoute,
  installKnotportdLocalDesktopDefaults,
  publishKnotportdRuntimeGraph,
  registerKnotportdRuntimeShutdownSteps,
  repairKnotportdDuplicatePtyPanes,
  startKnotportdHostSearchAndModels,
  startKnotportdManagedRuntimeReleases
} from '../knotportd/host-runtime/knotportd-runtime-attachments'

export async function activateBackendRuntime(
  host: BackendCoreHost,
  registerCleanup: (cleanup: BackendServiceCleanup) => void,
  profileShutdown: BackendCoreProfileShutdown,
  setObservabilityCleanup: (close: () => Promise<void>) => void
): Promise<Pick<KnotportdHandle, 'readiness'>> {
  const { options } = host
  const { time: timed, report: reportStartupTiming } = createKnotportdStartupTiming()
  // Overlap login-shell probing with imports and store startup.
  const loginEnvironment = adoptWslHostLoginEnvironmentLogged()
  const daemonStartup = (await prepareBackendDaemon(loginEnvironment, timed, registerCleanup)).ready
  const { KnotportRuntimeService } = await import('../runtime/knotport-runtime')
  const { createKnotportdRuntimeRpcServer } =
    await import('../knotportd/host-runtime/knotportd-runtime-rpc')
  const { registerHeadlessPtyRuntime } = await import('../ipc/pty/register-headless-runtime')
  const { getLocalPtyProvider } = await import('../ipc/pty/provider/registry')
  const { installKnotportdObservability } =
    await import('../knotportd/diagnostics/knotportd-observability')
  setObservabilityCleanup(installKnotportdObservability())
  const { ServeReadinessPublisher } = await import('../server/serve-readiness')
  const { servePublishMode } = await import('../server/serve-pairing-readiness')
  const { buildKnotportdServeReadiness } =
    await import('../knotportd/serve-startup/knotportd-serve-readiness')
  const { createKnotportdProfileStateStartup } =
    await import('../knotportd/profile-state/knotportd-profile-state-startup')
  const { daemonOwnsFreshPersistentPtys } =
    await import('../daemon/providers/lifecycle/daemon-provider-state')
  const { resolveDaemonSessionScrollbackRows } =
    await import('../daemon/sessions/daemon-session-scrollback-window')
  const { collectKnotportdHealth } = await import('../knotportd/diagnostics/knotportd-health')
  const { agentHookServer } = await import('../agent-hooks/server/agent-hook-server')
  await import('../agent-hooks/installation/managed-agent-hook-controls')
  const { agentHookRuntimeDeps } = await import('../agent-hooks/runtime/agent-hook-runtime-deps')
  const { installHookStatusSessionTabsRepublish } =
    await import('../agent-hooks/runtime/hook-status-session-tabs-republish')
  const {
    startKnotportdAgentHookServer,
    startKnotportdManagedAgentHooks,
    stopKnotportdAgentListeners
  } = await import('../knotportd/host-runtime/knotportd-managed-agent-hooks')
  const { AgentStatusObservedPaneIdentities, AgentStatusObservedPaneIdentityCapture } =
    await import('../runtime/terminal/identity/agent-status-observed-pane-identity')

  const { disposeWatcherProcessAndWait } =
    await import('../ipc/filesystem/watcher-process/parcel-watcher-process')

  let uninstallHookStatusRepublish = (): void => {}
  let uninstallObservedStatusIdentity = (): void => {}
  // Cleanups run in reverse: RPC, then recovery and watchers, then the final flush; the daemon
  // disconnect, registered above, runs last.
  // Registered first so it runs after every consumer of the orchestration database has stopped: a reclaim
  // commit while one still reads would rebuild its history caches on this thread.
  let returnFreePagesAtStop: (() => Promise<void>) | undefined
  registerCleanup(({ failed }) => (failed ? undefined : returnFreePagesAtStop?.()))
  registerCleanup(() => stopKnotportdAgentListeners(agentHookServer))
  registerCleanup(() => uninstallHookStatusRepublish())
  registerCleanup(() => uninstallObservedStatusIdentity())
  registerCleanup(profileShutdown.finalize)
  registerCleanup(stopKnotportdStructuredAgentSessions)
  registerCleanup(() => disposeWatcherProcessAndWait())
  const { startKnotportdDesktopPushService } =
    await import('../knotportd/host-runtime/knotportd-desktop-push')

  const runtimeUserDataPath = getAppEnvironment().getPath('userData')
  const { startEventLoopDelayProbe } = await import('../diagnostics/event-loop-delay-probe')
  startEventLoopDelayProbe('knotportd', runtimeUserDataPath)
  await timed('cli-launcher', () => host.prepareCliLauncher()).catch((error: unknown) => {
    console.warn('[knotportd] Could not prepare the profile CLI launcher', error)
  })
  const idleExitStartup = beginKnotportdIdleExit(runtimeUserDataPath)
  const { applyKnotportdSessionScannerIdleTimeout } =
    await import('../knotportd/host-runtime/knotportd-session-scanner-idle')
  await applyKnotportdSessionScannerIdleTimeout()
  // Initialize sealing before Store load unseals protected settings.
  await timed('secret-store', () => host.prepareSecrets(runtimeUserDataPath))
  const { store: profileStore, authority: profileStateAuthority } = await timed('profile', () =>
    createKnotportdProfileStateStartup(runtimeUserDataPath)
  )
  profileShutdown.store = profileStore
  installKnotportdDaemonProviderRelayRoute(daemonStartup, profileStore)
  const { installKnotportdUsageService } =
    await import('../knotportd/host-runtime/knotportd-usage-service')
  const usageClients = installKnotportdUsageService(
    profileStore,
    runtimeUserDataPath,
    registerCleanup
  )
  registerCleanup(() => worktreeRemovalLifetime.close())
  await timed('worktree-removals', () => prepareWorktreeRemovalsForStore(profileStore))
  const observedPaneIdentities = new AgentStatusObservedPaneIdentities()
  const observedStatusCapture = new AgentStatusObservedPaneIdentityCapture(observedPaneIdentities)
  uninstallObservedStatusIdentity = agentHookServer.subscribeEnrichedStatus((enriched) =>
    observedStatusCapture.observe(enriched)
  )
  // Subscribe before hooks start so early turns are counted.
  const { startKnotportdStats } = await import('../knotportd/host-runtime/knotportd-stats')
  const stats = startKnotportdStats(runtimeUserDataPath, agentHookServer, registerCleanup)
  await startKnotportdAgentHookServer(agentHookServer, {
    env: 'production',
    userDataPath: runtimeUserDataPath,
    statusHooksEnabled: isAgentStatusHooksEnabled(profileStore.getSettings()),
    // A candidate that is rejected is restored from a snapshot, so it must accept no agent's work until it commits.
    holdIngress: knotportdCandidateUncommitted()
  })

  // Reconcile, daemon and runtime all consume this environment.
  await timed('login-env-wait', () => loginEnvironment)
  const managedAgentHooks = startKnotportdManagedAgentHooks(
    profileStore,
    (enabled) => agentHookServer.setStatusHooksEnabled(enabled),
    registerCleanup
  )

  // Boots the chat writer during the daemon wait, after login env; restoration consumes this attempt.
  const { installLegacyJournalRetirementRelay } =
    await import('../native-chat/agent-session-journal/journal-legacy-retirement-relay')
  registerCleanup(installLegacyJournalRetirementRelay())
  const chatJournal = await startKnotportdAgentSessionRecordStoreOpen(profileStore)

  // Install the daemon provider before PTY handlers can route their first call.
  await daemonStartup

  // Runtime constructor callbacks use this index only after it is installed.
  let sessionSearch: { apply(settings: AiVaultSearchSettings): void; dispose(): void } | null = null
  const { knotportdCodexAccountHomes } =
    await import('../knotportd/account-launch/knotportd-codex-account-homes')
  const codexAccountHomes = knotportdCodexAccountHomes(
    () => profileStore.getSettings(),
    registerCleanup
  )

  // Gates open where each phase finishes today; RPC starts after all of them.
  const featureReadiness = installKnotportdFeatureReadiness()
  const { createKnotportdAccountServices } =
    await import('../knotportd/account-launch/knotportd-account-services')
  const accountLaunch = createKnotportdAccountServices({
    store: profileStore,
    setClaudeStatusLineListener: (listener) =>
      agentHookServer.setClaudeStatusLineListener(listener),
    registerCleanup,
    clientCodexHomes: codexAccountHomes
  })
  const { loadAgentSessionClaimSigner } =
    await import('../runtime/agent-session/ownership/agent-session-claim-identity')
  const { createKnotportdPairedEnvironmentOptions } =
    await import('../knotportd/host-runtime/knotportd-paired-environment-options')
  const pairedEnvironments = createKnotportdPairedEnvironmentOptions()
  const runtime = new KnotportRuntimeService(profileStore, stats, {
    legacyStructuredSessionTabIds: chatJournal.open.legacySessionTabIds,
    // Persistent signatures let restarted runtimes adopt PTYs owned before restart.
    agentSessionClaimSigner: loadAgentSessionClaimSigner(runtimeUserDataPath, runtimeUserDataPath),
    getAdditionalAiVaultCodexHomePaths: () => [
      ...codexAccountHomes.listSessionHomes(),
      ...(accountLaunch?.listCodexSessionHomes() ?? [])
    ],
    // WSL must retain desktop-pushed CODEX_HOME instead of host-selected resolvers.
    ...accountLaunch?.runtimeDeps,
    ...agentHookRuntimeDeps(agentHookServer, observedPaneIdentities, () =>
      profileStore.getSettings()
    ),
    // Resolve lazily because daemon swaps replace the provider after construction.
    getLocalProvider: () => getLocalPtyProvider(),
    ...pairedEnvironments.runtimeOptions,
    // Read current daemon ownership; failed/degraded launch cannot claim fresh PTY persistence.
    canRecoverPersistentLocalPtys: () => daemonOwnsFreshPersistentPtys(),
    // Node hosts cannot promote into desktop windows; override the constructor’s openable default.
    getDesktopWindowStatus: () => 'blocked',
    // No renderer reveals from this model; it keeps the daemon's live window, which deeper snapshot reads ask first.
    headlessTerminalScrollbackRows: resolveDaemonSessionScrollbackRows(),
    // Unchanged settings would reconstruct a healthy search index; deduplicate before apply.
    applySessionSearchSettings: (before, after) => {
      const next = changedAiVaultSearchSettings(before, after)
      if (next) {
        sessionSearch?.apply(next)
      }
    }
  })
  bindKnotportdStopTerminalAdmission(runtime.terminalUpdateAdmission)
  profileShutdown.paneGrids = runtime
  profileShutdown.paintLedger = runtime
  runtime.beginStructuredAgentSessionStartupOpen(chatJournal.maintenanceAfter, chatJournal.open)
  const relay = await attachKnotportdRuntimeServices({
    runtime,
    store: profileStore,
    registerCleanup,
    attachAccounts: () => accountLaunch?.attachToRuntime(runtime)
  })
  // A headless host dials its own paired servers; one removed by `knotport environment rm` must stop.
  const { watchRemovedRuntimeEnvironmentTransports } =
    await import('../ipc/runtime-environments/catalog/runtime-environment-removed-transports')
  registerCleanup(watchRemovedRuntimeEnvironmentTransports(runtimeUserDataPath))
  // Restore prior desktop-pushed account selection before automations or CLI launches.
  const { restoreKnotportdHostAccountLaunchEnv } =
    await import('../knotportd/account-launch/knotportd-host-account-launch-env-store')
  restoreKnotportdHostAccountLaunchEnv(runtime, runtimeUserDataPath)
  featureReadiness.open('accounts')
  sessionSearch = await startKnotportdHostSearchAndModels(profileStore, runtimeUserDataPath)
  featureReadiness.open('sessionSearch')
  await repairKnotportdDuplicatePtyPanes(profileStore, runtime)

  // Status changes must republish session.tabs to paired clients.
  uninstallHookStatusRepublish = installHookStatusSessionTabsRepublish(
    agentHookServer,
    () => runtime
  )
  registerCleanup(runtime.attachAgentStatusStore(agentHookServer))

  // Headless registration threads Store into persistence; account homes prefer client then host selection.
  // WSL has no host selection and keeps the desktop-prepared environment.
  await registerHeadlessPtyRuntime(
    runtime,
    async (target, launchEnv, context) =>
      (await codexAccountHomes.selectLaunchHome(target, launchEnv, context)) ??
      (accountLaunch ? accountLaunch.prepareCodexHome(target, launchEnv, context) : null),
    () => profileStore.getSettings(),
    accountLaunch?.prepareClaudeAuth,
    profileStore,
    accountLaunch?.prepareCodexSessionResume
  )

  // Recover browser/orchestration authority before clients attach to the runtime graph.
  runtime.rehydrateClientHostedBrowserPages()
  dropUnhostedClientBrowserTabs(runtime)

  await restoreKnotportdTerminalAuthority(runtime, timed, featureReadiness)
  runtime.agentTransitions.seedRestoredRows()
  void runtime.sidebarFacts?.reconcileSortStampTiers(getLocalPtyProvider())

  registerKnotportdRuntimeShutdownSteps(runtime, registerCleanup)
  returnFreePagesAtStop = async () => {
    const { maintainOrchestrationDbAtQuit } =
      await import('../runtime/orchestration/db/maintenance/orchestration-db-incremental-conversion')
    await maintainOrchestrationDbAtQuit(runtime, { convert: false })
  }

  // Recovery establishes terminal/dispatch identities before fencing observations.
  observedStatusCapture.attach(runtime)
  agentHookServer.setCliWriterExecutionMatcher(observedPaneIdentities, runtime)
  agentHookServer.setClaudePermissionHolds(runtime.terminalWorkerApprovals)
  await publishKnotportdRuntimeGraph(runtime)

  const connector = await installKnotportdConnectorHost(runtime, profileStore, registerCleanup)
  await installKnotportdLocalDesktopDefaults(runtime, profileStore)

  const bindHost = resolveKnotportdBindHost(options.bind)
  const rpc = createKnotportdRuntimeRpcServer(runtime, runtimeUserDataPath, options, bindHost)
  pairedEnvironments.bindRpc(rpc)
  // Before RPC admits clients: the Tauri window reads the desktop channel list once.
  knotportdDesktopHostHooks()?.rpc(rpc, relay)
  runtime.setAgentSenderPeerKey(() => rpc.getE2EEPublicKey())
  // Stop RPC before cleanup can tear down writers and runtime state.
  registerCleanup(() => rpc.stop())
  await timed('rpc', () => rpc.start())
  // Nothing below may reach a client until a candidate's supervisor has durably committed it.
  const collectHealth = await commitKnotportdCandidateWithHealth(
    () =>
      collectKnotportdHealth(
        getAppEnvironment().getVersion(),
        profileStateAuthority,
        idleExitStartup.previousIdleStop
      ),
    () => ({
      pid: process.pid,
      runtimeId: runtime.getRuntimeId(),
      boundEndpoint: rpc.getWebSocketEndpoint()
    })
  )
  rpc.openCommittedAdmission()
  await agentHookServer.openHeldIngress()
  worktreeRemovalLifetime.resume(() => runtime.finishInterruptedWorktreeRemovals())
  sweepLeftoverWorktreeTrash(profileStore)
  startKnotportdSchedulers(runtime, profileStore, usageClients, registerCleanup)
  connector.connect()
  relay.start(rpc)
  startKnotportdDesktopPushService(runtime, rpc)
  console.error(`[knotportd] ${describeKnotportdBindExposure(bindHost)}`)

  const readiness = await buildKnotportdServeReadiness({
    options,
    runtimeId: runtime.getRuntimeId(),
    rpc,
    collectHealth
  })

  await new ServeReadinessPublisher().publish(readiness, servePublishMode(options))
  // Background chat-journal maintenance, CI-line watches and runtime release reclaim start once this host is serving.
  chatJournal.serving(runtime)
  await startKnotportdManagedRuntimeReleases(runtime)
  reportStartupTiming()
  managedAgentHooks.readinessPublished()

  await idleExitStartup.start({
    rpc,
    agentStates: () => agentHookServer.getStatusSnapshot(),
    hasStagedMigration: () => profileStore.hasStagedKnotportdMigrationCatalog(),
    automationsBusy: () => knotportdSchedulersKeepHostBusy(runtime, profileStore),
    emulatorsBusy: async () =>
      (await runtime.getEmulatorBridge()?.hasLiveManagedSessions()) ?? false,
    registerCleanup
  })
  return { readiness }
}
