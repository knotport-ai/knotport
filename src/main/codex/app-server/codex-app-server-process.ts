import { claimOrdinaryProviderProcess } from '../../security/ordinary-provider-input'
import { matchesOrdinaryCodexTurnPolicy } from './codex-ordinary-turn-policy'
import type { ProviderProcessSpawner } from '../../provider-process/provider-process-spawn'
import { spawnManagedProviderProcess } from '../../provider-process/managed-provider-process'
import { createClaudeChildTreeReaper } from '../../claude/child-process/claude-agent-sdk-exit-proof'
import type { ProviderProcessLaunch } from '../../provider-process/provider-process-launch'
import {
  directProviderSpawnAdmission,
  spawnWithProviderAdmission
} from '../../provider-relay/provider-relay-route'
import {
  keptInitializeResult,
  openRelayedCodexAppServer,
  type CodexAppServerRelayAs
} from './codex-app-server-relay'
import { wrapProviderProcessLaunchWithWorkspaceSandbox } from '../../security/universal-agent-sandbox'
import { claimCodexBotOwnerTurn } from './codex-app-server-owner-turn'
import { GITHUB_BROKER_STATUS_ENV } from '../../../shared/security/github-broker-contract'
import {
  beginOrdinaryOwnerInput,
  ordinaryOwnerInputCurrent,
  takeOrdinaryOwnerControl,
  mayUseOrdinaryOwnerLaunch
} from '../../security/ordinary-owner-execution'
export async function startCodexAppServerProcess(
  launch: ProviderProcessLaunch,
  spawnImpl: ProviderProcessSpawner,
  relayAs?: CodexAppServerRelayAs
) {
  const sandbox = launch.sandbox
  const candidate =
    sandbox && mayUseOrdinaryOwnerLaunch(sandbox, process.platform)
      ? sandbox.ordinaryOwnerLaunch
      : undefined
  if (candidate && relayAs) {
    throw new Error('Ordinary owner execution requires a dedicated local provider')
  }
  const sandboxedLaunch = wrapProviderProcessLaunchWithWorkspaceSandbox(launch)
  const ordinary = claimOrdinaryProviderProcess(sandbox, sandboxedLaunch)
  const botTurn = ordinary
    ? undefined
    : claimCodexBotOwnerTurn(launch, !relayAs && sandboxedLaunch.sandboxed)
  const guardedPath =
    process.platform === 'darwin' && (ordinary || sandboxedLaunch.env?.[GITHUB_BROKER_STATUS_ENV])
      ? sandboxedLaunch.env?.PATH
      : undefined
  // Answers to this app's own requests pass a reattach's hold; everything else waits for the chat.
  let requestFloor = Number.POSITIVE_INFINITY
  const relayed = relayAs
    ? await openRelayedCodexAppServer(sandboxedLaunch, relayAs, () => requestFloor)
    : null
  const direct = () =>
    spawnManagedProviderProcess(sandboxedLaunch, {
      spawnImpl,
      site: 'codex-app-server-teardown'
    })
  const admit = directProviderSpawnAdmission()
  const managed =
    relayed?.managed ?? (admit ? await spawnWithProviderAdmission(admit, direct) : direct())
  const { child } = managed
  // The daemon reaps a relayed agent's group itself.
  const tree = relayed
    ? undefined
    : createClaudeChildTreeReaper(child, {
        site: 'codex-app-server-child-close',
        exited: () => managed.rootVerdict === 'exited',
        supervised: managed.supervised
      })
  const reattached = relayed?.reattached === true
  const keptInitialize = reattached ? keptInitializeResult(relayed.child) : null
  requestFloor = relayed?.child.attachResult?.maxClientRequestId ?? 0
  const ordinaryThreadModes = new Map<string, string>()
  function validateInput(method: string, params?: Record<string, unknown>): Error | undefined {
    if (ordinary && !ordinary.current()) {
      return new Error('The local owner session authority is no longer current')
    }
    const submittedMessageId = params?.clientUserMessageId
    if (ordinary && (method === 'turn/start' || method === 'turn/steer')) {
      const thread = typeof params?.threadId === 'string' ? params.threadId : undefined
      const mode = ordinary.inputPermissionMode
      if (
        ordinary.started ||
        typeof submittedMessageId !== 'string' ||
        !ordinaryOwnerInputCurrent(ordinary, submittedMessageId) ||
        !thread ||
        (method === 'turn/start'
          ? !matchesOrdinaryCodexTurnPolicy(mode, params)
          : ordinaryThreadModes.get(thread) !== mode || mode === undefined)
      ) {
        return new Error('The provider input no longer matches the current local owner submission')
      }
      beginOrdinaryOwnerInput(ordinary)
    }
    if (
      ordinary &&
      (method === 'thread/fork' ||
        (method === 'thread/compact/start' && !takeOrdinaryOwnerControl(ordinary, 'compact')))
    ) {
      return new Error('This operation requires a separately authorized provider session')
    }

    return undefined
  }
  return {
    ordinary,
    botTurn,
    shellPath: sandboxedLaunch.sandboxed || ordinary ? guardedPath : undefined,
    relayed,
    managed,
    child,
    tree,
    keptInitialize,
    requestFloor,
    validateInput,
    ordinaryThreadModes
  }
}
