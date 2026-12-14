import { prepareWorkspaceSandbox } from '../../../security/workspace-sandbox-guard'
import { decideAcpOwnerLaunch, proveAcpOrdinarySpawnIsPrivate } from './acp-ordinary-owner-launch'
import { directProviderSpawnAdmission } from '../../../provider-relay/provider-relay-route'
import { asReattachHistory } from '../../history/acp-reattach-history'
import { acpClientInfo } from '../../launch/acp-client-info'
import { acpSpawnWindowKey, withAcpSpawnWindow } from '../../launch/acp-launch-gate'
import {
  acpLaunchConnect,
  connectAcpWithSpawnAdmission,
  currentAcpLaunchAccount
} from '../../launch/acp-structured-launch-preparation'
import { acpProcessCwd } from '../../launch/acp-launch-invocation'
import {
  acpProcessEnvironment,
  sharedLaunchAccountKey
} from '../../launch/acp-structured-launch-resolution'
import { acpKeptLaunchStale, launchRelayedAcpAgent } from '../../process/acp-kept-agent'
import { acpLaunchNote, keptAcpLaunchPermission } from '../../process/acp-kept-launch-permission'
import { acpSpecRelays } from '../../process/acp-relay-work-markers'
import type { AcpStructuredConnection } from '../../process/acp-structured-connection'
import { withAcpUrlElicitation } from '../../requests/acp-url-elicitation'
import { acpSharedToolLaunch } from '../acp-shared-tool-launch'
import { acpRunRequests } from '../acp-tool-free-run'
import { wrapProviderProcessLaunchWithWorkspaceSandbox } from '../../../security/universal-agent-sandbox'
import type { AcpSpawnInput, AcpSpawnResult } from './acp-structured-spawn-types'

/** Acquires the account's startup window, spawns (or reattaches) the ACP connection, and hands
 *  window ownership to `track` once the connection is created. */
export async function spawnAcpStructuredConnection(input: AcpSpawnInput): Promise<AcpSpawnResult> {
  const { deps, acquire, run, launch, sessionId, now, closedBeforeSpawn, slot, whenLane } = input
  const { spec } = launch
  const accountHome =
    launch.accountHome ?? launch.launchedAccountHome ?? acquire.launch?.accountHome
  return withAcpSpawnWindow(
    spec.launchGate,
    accountHome,
    acquire.signal,
    () => {
      void launch.release?.().catch(() => undefined)
      closedBeforeSpawn()
    },
    async (releaseWindow, handoff) => {
      const decision = decideAcpOwnerLaunch(launch, run.permissionMode)
      const ordinary = decision.kind === 'native' ? decision.grant : undefined
      // Capture selection before any async gate. An unchanged provider label is not an account proof.
      const initialAccountKey = ordinary ? sharedLaunchAccountKey(launch) : undefined
      const initialLoginRevision = ordinary
        ? spec.launchAccount?.directLoginRevision?.()
        : undefined
      if (ordinary) {
        if (
          ordinary.sessionId !== sessionId ||
          ordinary.fence !== run.fence ||
          ordinary.spawnToken !== run.spawnToken ||
          run.identity.agent !== spec.agent
        ) {
          throw new Error(
            'The ACP launch no longer matches the host-authorized session and provider'
          )
        }
        await proveAcpOrdinarySpawnIsPrivate(sessionId)
      } else {
        if (decision.reason === 'native-mode-unavailable') {
          throw new Error('The selected provider cannot enforce this chat’s native permission mode')
        }
        if (decision.reason !== 'owner-authority-unavailable') {
          deps.logger?.warn('ACP launch requires protected execution', {
            scope: 'acp-process-custody',
            sessionId,
            reason: decision.reason
          })
        }
        await prepareWorkspaceSandbox()
      }
      const admit = directProviderSpawnAdmission()
      const resolveProcessCwd = () =>
        acpProcessCwd(launch).catch(async (error: unknown) => {
          await launch.release?.().catch(() => undefined)
          throw error
        })
      // Relay candidates need their cwd for routing. Direct-only launches can wait for admission.
      const processCwd = admit && !acpSpecRelays(deps.spec) ? undefined : await resolveProcessCwd()
      const useSharedServer = Boolean(
        input.sharedServers && !launch.confinedPolicy && spec.sharedServer
      )
      const preflighted =
        admit || useSharedServer
          ? undefined
          : await acpLaunchConnect(deps, launch, closedBeforeSpawn)
      const { command, args } = launch
      // Dedicated single-process and confined launches never publish shared-server disk tokens.
      const toolLaunch =
        launch.confinedPolicy || (spec.sharedServer && !useSharedServer)
          ? { ...launch, spec: { ...spec, sharedToolProcess: undefined } }
          : launch
      const rawProcessLaunch = {
        sandbox: {
          ...launch.sandbox,
          ordinaryOwnerLaunch: ordinary,
          sessionId,
          writableRoots: [...(launch.sandbox?.writableRoots ?? []), launch.cwd]
        },
        command,
        args,
        cwd: processCwd ?? launch.cwd,
        ...acpProcessEnvironment(toolLaunch)
      }
      // Shared servers (e.g. pooled `agy acp`) finalize args/provider env inside `sharedServers.open()`
      // and serve multiple workspaces, so only dedicated single-session spawns wrap here.
      const processLaunch =
        useSharedServer || ordinary
          ? rawProcessLaunch
          : wrapProviderProcessLaunchWithWorkspaceSandbox(rawProcessLaunch, { sessionId })
      const shared = acpSharedToolLaunch(toolLaunch, { sessionId })
      const relayed = ordinary
        ? null
        : await shared.relay((kept) => launchRelayedAcpAgent(input, kept, processLaunch))
      if (relayed?.reattached) {
        releaseWindow()
      }
      try {
        const sharedTools = shared.take(relayed?.reattached === true, launch.resume?.sessionId)
        const launchPermission = await keptAcpLaunchPermission(spec, relayed, launch, run)
        // Cancellation owns no connection yet: the relayed agent goes as a tracked one would.
        if (relayed && input.abandoned()) {
          await relayed.managed.close().catch(() => undefined)
        }
        const fullAccess = launchPermission.permission === 'full-access'
        const connectionOptions = {
          ...(relayed ? { relayed } : {}),
          clientInfo: acpClientInfo(spec),
          // Only a chat can show a URL request's card, so other connections never advertise it.
          clientCapabilities: withAcpUrlElicitation(spec.dialect.clientCapabilities),
          retryBusyPrompts: spec.agent === 'omp',
          concurrentPrompts: spec.dialect.promptSteers === true,
          ...(spec.signIn ? { signIn: spec.signIn } : {}),
          ...acpRunRequests(launch, input.getSession, input.prompts),
          onExtensionNotification: (method: string, params: unknown) =>
            whenLane(() => {
              relayed?.turns.observeSessionUpdate(params)
              if (slot.reattaching) {
                slot.history?.keep(method, params)
              }
              const sent = slot.reattaching ? asReattachHistory(params) : params
              slot.lane?.apply(slot.lane.translator.notification(method, sent, now()))
            }),
          onDiagnostic: (message: string) =>
            deps.logger?.warn('ACP agent protocol diagnostic', {
              scope: 'acp-diagnostic',
              sessionId,
              message
            }),
          // Protocol loss may leave the process alive; stdout EOF alone does not trigger this.
          onClose: (error: Error) => {
            slot.disposeChildObserver?.()
            const session = input.getSession()
            session?.historyCatchUp?.abort()
            input.onConnectionLost(session, error)
          },
          // Read final diagnostics at process exit, which may follow stdout EOF.
          onExit: () => {
            slot.disposeChildObserver?.()
            releaseWindow()
            sharedTools?.end()
            const session = input.getSession()
            session?.historyCatchUp?.abort()
            input.onExit(session)
          }
        }
        const connection = await shared.beforeSpawn(
          connectAcpWithSpawnAdmission(relayed ? undefined : admit, launch.release, async () => {
            const cwd = processCwd ?? (await resolveProcessCwd())
            // The last wait before the spawn.
            let spawning = await currentAcpLaunchAccount(launch, closedBeforeSpawn)
            if (ordinary) {
              const verified = decideAcpOwnerLaunch(spawning, run.permissionMode)
              if (
                verified.kind !== 'native' ||
                verified.grant !== ordinary ||
                sharedLaunchAccountKey(spawning) !== initialAccountKey ||
                spawning.spec.launchAccount?.directLoginRevision?.() !== initialLoginRevision ||
                spawning.accountHome !== launch.accountHome ||
                spawning.cwd !== launch.cwd ||
                spawning.command !== launch.command ||
                spawning.spec !== spec
              ) {
                throw new Error('The ACP account or process custody changed before launch')
              }
            }
            let opened: AcpStructuredConnection
            if (useSharedServer && input.sharedServers && !relayed) {
              let accountKey = sharedLaunchAccountKey(spawning)
              const directLoginRevision = spawning.spec.launchAccount?.directLoginRevision
              const authSignature = spawning.antigravityChatAuth
                ? JSON.stringify(spawning.antigravityChatAuth)
                : undefined
              const sharedServerConfig =
                typeof spec.sharedServer === 'object' ? spec.sharedServer : undefined
              const pendingRefresh: { current: Promise<unknown> | null } = { current: null }
              try {
                opened = await input.sharedServers.open({
                  launch: { ...processLaunch, cwd },
                  sessionId,
                  resumeSessionId: spawning.resume?.sessionId,
                  kept: spawning.kept,
                  keptStale: (note) => acpKeptLaunchStale(spawning, true, note),
                  dialect: spec.dialect,
                  launchNote: acpLaunchNote(spawning.fullAccess, spawning.toolsKey),
                  credentialStoreKey: acpSpawnWindowKey(accountHome),
                  prefixArgs: spawning.prefixArgs,
                  stripArgs: sharedServerConfig?.stripArgs,
                  resolveArgs: sharedServerConfig?.resolveArgs,
                  isolatedCwd: sharedServerConfig?.isolatedCwd,
                  options: connectionOptions,
                  version: spawning.version,
                  accountKey,
                  refreshAccountKey: async () => {
                    const run = currentAcpLaunchAccount(spawning, closedBeforeSpawn, {
                      force: true
                    }).then((next) => {
                      spawning = next
                      accountKey = sharedLaunchAccountKey(next)
                      return accountKey
                    })
                    pendingRefresh.current = run
                    try {
                      return await run
                    } finally {
                      if (pendingRefresh.current === run) {
                        pendingRefresh.current = null
                      }
                    }
                  },
                  authSignature,
                  ...(directLoginRevision
                    ? {
                        loginRevision: () => (accountKey === '' ? directLoginRevision() : undefined)
                      }
                    : {}),
                  sharedToolProvider: spec.sharedToolProcess ? spec.agent : undefined,
                  privateTempDirectory: spec.privateTempDirectory,
                  agent: spec.agent,
                  dataDirectory: deps.dataDirectory,
                  launchGate: spec.launchGate,
                  clientInfo: connectionOptions.clientInfo,
                  clientCapabilities: connectionOptions.clientCapabilities,
                  signal: acquire.signal,
                  closedBeforeSpawn,
                  resolveCwd: spec.processCwd,
                  logger: deps.logger,
                  onServerSpawned: (server) =>
                    spec.launchAccount?.spawned?.(server, {
                      sessionId,
                      ...(server.spec.accountKey === undefined
                        ? {}
                        : { key: server.spec.accountKey })
                    })
                })
                if (opened.kept && spawning.resume?.sessionId) {
                  void sharedTools
                    ?.ensurePublished(spawning.resume.sessionId)
                    .catch(() => undefined)
                }
              } catch (error) {
                // Keep the spawn window held until an aborted mid-open credential preparation settles.
                await pendingRefresh.current?.catch(() => undefined)
                await spawning.release?.().catch(() => undefined)
                throw error
              }
              if (spawning.release) {
                const releaseFiles = spawning.release
                opened.onExit(() => void releaseFiles().catch(() => undefined))
              }
            } else {
              const connect =
                preflighted ?? (await acpLaunchConnect(deps, launch, closedBeforeSpawn))
              opened = shared.connecting(connect)({ ...processLaunch, cwd }, connectionOptions)
            }
            if (!spec.permissionModeConfig) {
              input.options.applied.set('permissionMode', fullAccess ? 'full-access' : 'ask')
            }
            // From here, cancellation closes this connection even before exit is proven.
            try {
              input.track(opened, spawning, handoff())
            } catch (error) {
              const closed = await opened.close().catch(() => false)
              if (closed || opened.sharedHasLiveSiblings) {
                releaseWindow()
              } else {
                opened.onExit(releaseWindow)
              }
              throw error
            }
            return opened
          })
        )
        return {
          connection,
          relayed,
          sharedTools,
          launchPermission,
          releaseSpawnWindow: releaseWindow
        }
      } catch (error) {
        if (relayed && !relayed.reattached) {
          const closed = await relayed.managed.close().catch(() => null)
          if (closed?.root !== 'exited') {
            relayed.managed.onExit(handoff())
          }
        }
        throw error
      }
    }
  )
}
