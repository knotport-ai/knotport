// Preferred ports may belong to other runtimes; tunnel to the active slot's published bound port.
import {
  getRuntimeSshAccess,
  type KnownRuntimeEnvironment
} from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import type { SshTarget } from '../../../shared/remote-runtime/ssh/ssh-types'
import type { ServeReadiness } from '../../server/serve-readiness'
import { managedKnotportdInstallDir } from './knotportd-managed-runtime-context'
import { resolveKnotportdRemoteContext } from '../install/knotportd-remote-context'
import {
  parseKnotportdReadinessWaitOutput,
  readKnotportdReadinessNowCommand
} from '../install/knotportd-remote-readiness-wait'
import {
  execKnotportdRemote,
  type KnotportdRemoteExecTarget
} from '../install/knotportd-remote-runtime-control'
import type {
  KnotportdHostTarget,
  KnotportdHostTransport
} from '../install/knotportd-host-transport'
import { parsePairingCode } from '../../../shared/remote-runtime/pairing/pairing'

export type KnotportdTunnelPortInput = {
  environment: KnownRuntimeEnvironment
  target: SshTarget
  connection: KnotportdHostTransport
}

export function knotportdBoundPort(
  readiness: Pick<ServeReadiness, 'boundEndpoint'>
): number | null {
  if (!readiness.boundEndpoint) {
    return null
  }
  try {
    const port = Number(new URL(readiness.boundEndpoint).port)
    return Number.isInteger(port) && port > 0 && port <= 65_535 ? port : null
  } catch {
    return null
  }
}

async function readManagedKnotportdSlotReadiness(
  target: KnotportdRemoteExecTarget & { remoteInstallDir: string }
): Promise<ServeReadiness | null> {
  const parsed = parseKnotportdReadinessWaitOutput(
    target.host,
    await execKnotportdRemote(
      target,
      readKnotportdReadinessNowCommand(target.host, target.remoteInstallDir)
    )
  )
  return parsed.state === 'ready' ? parsed.readiness : null
}

export async function readActiveManagedKnotportdReadiness(input: {
  target: KnotportdHostTarget
  connection: KnotportdHostTransport
}): Promise<ServeReadiness | null> {
  const context = await resolveKnotportdRemoteContext(input.target, input.connection)
  const active = context.activationRecord.active
  if (!active) {
    return null
  }
  return readManagedKnotportdSlotReadiness({
    conn: context.connection,
    host: context.host,
    remoteHome: context.remoteHome,
    remoteInstallDir: managedKnotportdInstallDir(context, active)
  })
}

async function readActiveSlotBoundPort(input: KnotportdTunnelPortInput): Promise<number | null> {
  if (!input.environment.knotportdDeployment) {
    return null
  }
  const readiness = await readActiveManagedKnotportdReadiness(input)
  return readiness ? knotportdBoundPort(readiness) : null
}

export async function resolveManagedKnotportdTunnelPort(
  input: KnotportdTunnelPortInput
): Promise<number> {
  const access = getRuntimeSshAccess(input.environment)
  if (!access) {
    throw new Error('Managed knotportd environment is missing its SSH tunnel dependency.')
  }
  try {
    return (await readActiveSlotBoundPort(input)) ?? access.remotePort
  } catch (error) {
    // Post-forward identity validation still detects a wrong server when falling back.
    console.warn(
      '[ssh] Could not read the managed Knotport server port; trying the preferred one:',
      error
    )
    return access.remotePort
  }
}

/** Missing or unreadable published ports never justify moving an existing tunnel. */
export async function readManagedKnotportdPublishedPort(
  input: KnotportdTunnelPortInput
): Promise<number | null> {
  try {
    return await readActiveSlotBoundPort(input)
  } catch {
    return null
  }
}

/** The server key the active slot offers to new pairings; null when unpublished or unreadable. */
export async function readManagedKnotportdPublishedKey(
  input: KnotportdTunnelPortInput
): Promise<string | null> {
  if (!input.environment.knotportdDeployment) {
    return null
  }
  try {
    const readiness = await readActiveManagedKnotportdReadiness(input)
    return readiness?.pairing.available
      ? (parsePairingCode(readiness.pairing.url)?.publicKeyB64 ?? null)
      : null
  } catch {
    return null
  }
}
