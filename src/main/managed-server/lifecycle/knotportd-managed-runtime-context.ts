import { resolveEnvironment } from '../../../shared/remote-runtime/host-store/runtime-environment-store'
import {
  isKnotportdUncountedTerminalsDeferral,
  KNOTPORTD_UPDATE_TERMINALS_RUNNING_CODE
} from '../../../shared/remote-runtime/knotportd-lifecycle/knotportd-managed-runtime'
import {
  getKnotportdSshDeployment,
  type KnownRuntimeEnvironment,
  type KnotportdSshDeploymentLink
} from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import { getManagedKnotportdFenceEnvironmentId } from '../../../shared/remote-runtime/ssh/managed-knotportd-ssh-owner'
import type { ServeReadiness } from '../../server/serve-readiness'
import { computeLocalKnotportdBuildHash } from '../install/knotportd-local-build-hash'

import type { KnotportdHostTarget } from '../install/knotportd-host-transport'
import type { KnotportdActivationRecord } from '../activation/knotportd-activation-record'
import {
  admitConfirmedIncumbent,
  admitKnotportdRecordForIntent,
  type KnotportdUpdateIntent
} from './knotportd-managed-update-decision'
import {
  type KnotportdTerminalCensus,
  UNVERIFIABLE_KNOTPORTD_TERMINAL_CENSUS
} from '../../../shared/remote-runtime/knotportd-lifecycle/knotportd-terminal-census'
import { probeActiveKnotportdReadiness } from '../activation/knotportd-active-readiness'
import {
  resolveKnotportdRemoteContext,
  type KnotportdRemoteContext
} from '../install/knotportd-remote-context'
import { KNOTPORTD_INSTALL_MODEL } from '../install/remote-install-model'
import { computeRemoteInstallDir } from '../install/remote-versioned-install'
import {
  getSshConnectionManager,
  getSshTargetRegistryStore
} from '../../ssh/targets/ssh-target-registry'

const KNOTPORTD_BIND_HOST = '127.0.0.1'

// Pinned slots must fail on absent markers rather than silently use host Node.
const MANAGED_KNOTPORTD_LEGACY_NODE_PATH = ''

export function requireManagedKnotportdInfrastructure() {
  const targetStore = requireManagedKnotportdTargetStore()
  const connectionManager = getSshConnectionManager()
  if (!connectionManager) {
    throw new Error(
      'SSH is unavailable on this client; this host’s Knotport server is unverifiable.'
    )
  }
  return { connectionManager, targetStore, claims: targetStore.getKnotportdRuntimeClaims() }
}

export function requireManagedKnotportdTargetStore() {
  const targetStore = getSshTargetRegistryStore()
  if (!targetStore) {
    throw new Error('SSH target state is unavailable; this host’s Knotport server is unverifiable.')
  }
  return targetStore
}

export const WSL_HOST_SERVER_ACTION_MESSAGE =
  'Knotport runs this server in a WSL distro for you. To stop it, remove the WSL host in Knotport; to remove the host without contacting its distro, run `knotport environment forget --environment <name> --yes`.'

export async function requireManagedKnotportdEnvironment(
  userDataPath: string,
  selector: string
): Promise<{ environment: KnownRuntimeEnvironment; deployment: KnotportdSshDeploymentLink }> {
  const environment = await resolveEnvironment(userDataPath, selector)
  const deployment = getKnotportdSshDeployment(environment)
  // #49180: a WSL host's server is stopped by removing the host, not by these SSH actions.
  if (environment.knotportdDeployment?.kind === 'wsl') {
    throw new Error(WSL_HOST_SERVER_ACTION_MESSAGE)
  }
  if (!deployment || environment.connectionDependency !== 'ssh-tunnel') {
    throw new Error('This server is not managed through a knotportd SSH deployment.')
  }
  return { environment, deployment }
}

export async function resolveLinkedKnotportdContext(
  environment: KnownRuntimeEnvironment,
  deployment: KnotportdSshDeploymentLink,
  signal?: AbortSignal
): Promise<KnotportdRemoteContext> {
  const { connectionManager, targetStore } = requireManagedKnotportdInfrastructure()
  const target = targetStore.getTarget(deployment.sshTargetId)
  if (
    !target ||
    target.generation !== deployment.sshTargetGeneration ||
    getManagedKnotportdFenceEnvironmentId(target) !== environment.id
  ) {
    throw new Error('The SSH registration for this host’s Knotport server is no longer valid.')
  }
  const connection = await connectionManager.connect(target)
  return resolveKnotportdRemoteContext(target, connection, signal)
}

export function managedKnotportdSlot(
  context: KnotportdRemoteContext<KnotportdHostTarget>,
  port: number,
  signal?: AbortSignal
) {
  return {
    conn: context.connection,
    host: context.host,
    remoteHome: context.remoteHome,
    nodePath: MANAGED_KNOTPORTD_LEGACY_NODE_PATH,
    userDataDir: context.userDataDir,
    bindHost: KNOTPORTD_BIND_HOST,
    port,
    signal
  }
}

export function managedKnotportdInstallDir(
  context: KnotportdRemoteContext<KnotportdHostTarget>,
  version: string
): string {
  return computeRemoteInstallDir(
    KNOTPORTD_INSTALL_MODEL,
    context.remoteHome,
    version,
    context.host.pathFlavor
  )
}

/** Accept readiness only from the build this client holds. */
export function probeManagedKnotportdReadiness(
  context: KnotportdRemoteContext<KnotportdHostTarget>,
  localKnotportdDir: string,
  fullVersion: string,
  signal?: AbortSignal
): Promise<ServeReadiness> {
  return probeActiveKnotportdReadiness(
    {
      conn: context.connection,
      host: context.host,
      remoteInstallDir: managedKnotportdInstallDir(context, fullVersion),
      signal
    },
    { buildHash: computeLocalKnotportdBuildHash(localKnotportdDir), fullVersion }
  )
}

export function managedKnotportdDeployPolicy(
  context: Pick<KnotportdRemoteContext<KnotportdHostTarget>, 'activationRecord'>,
  appVersion: string,
  intent: KnotportdUpdateIntent,
  /** Update anyway's confirmed incumbent: a build activated since then is refused. */
  confirmed?: { incumbentVersion: string | null }
): {
  census: KnotportdTerminalCensus
  recountCensus: () => Promise<KnotportdTerminalCensus>
  releaseIncumbentAdmission: () => Promise<void>
  censusRecord: KnotportdActivationRecord
  admitRecord: (record: KnotportdActivationRecord, candidateVersion: string) => string | null
} {
  // Only the active daemon can count sessions; guessing zero risks restarting live terminals.
  const census: KnotportdTerminalCensus = context.activationRecord.active
    ? UNVERIFIABLE_KNOTPORTD_TERMINAL_CENSUS
    : { liveSessions: 0, startedSinceActivation: 0, daemonProtocolVersion: null }
  return {
    census,
    recountCensus: async () => census,
    releaseIncumbentAdmission: async () => {},
    censusRecord: context.activationRecord,
    // Only the fenced read can reject newer migrated state or rolled-back builds on this unlinked path.
    admitRecord: confirmed
      ? admitConfirmedIncumbent(
          admitKnotportdRecordForIntent(intent, appVersion),
          confirmed.incumbentVersion
        )
      : admitKnotportdRecordForIntent(intent, appVersion)
  }
}

// Force can override live terminal counts, and an answered uncounted census once the planner proves no daemon is running.
export function isForceableKnotportdDeferral(deferral: {
  code: string
  forceable?: true
}): boolean {
  return (
    deferral.code === KNOTPORTD_UPDATE_TERMINALS_RUNNING_CODE ||
    (deferral.forceable === true && isKnotportdUncountedTerminalsDeferral(deferral.code))
  )
}
