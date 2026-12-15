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
import { GITHUB_BROKER_STATUS_ENV } from '../../../shared/security/github-broker-contract'

export async function startCodexAppServerProcess(
  launch: ProviderProcessLaunch,
  spawnImpl: ProviderProcessSpawner,
  relayAs?: CodexAppServerRelayAs
) {
  const sandboxedLaunch = wrapProviderProcessLaunchWithWorkspaceSandbox(launch)
  const guardedPath =
    process.platform === 'darwin' &&
    (sandboxedLaunch.nativeOwnerExecution || sandboxedLaunch.env?.[GITHUB_BROKER_STATUS_ENV])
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
  return {
    shellPath: sandboxedLaunch.sandboxed || sandboxedLaunch.nativeOwnerExecution ? guardedPath : undefined,
    relayed,
    managed,
    child,
    tree,
    keptInitialize,
    requestFloor
  }
}
