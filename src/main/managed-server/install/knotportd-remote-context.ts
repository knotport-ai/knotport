import type { NodeRuntimeTarget } from '../../../shared/node-runtime/node-runtime-pin'
import type { SshTarget } from '../../../shared/remote-runtime/ssh/ssh-types'
import type { KnotportdActivationRecord } from '../activation/knotportd-activation-record'
import { readKnotportdActivationRecord } from '../activation/knotportd-activation-record-store'
import { resolveKnotportdRuntimeTarget } from '../lifecycle/knotportd-runtime-target'
import { LINUX_LIBC_FIRST_PROBE } from '../../node-runtime/linux-libc-probe'
import { execCommand } from '../../ssh/remote-exec/remote-exec-command'
import { prepareWindowsKnotportdHost } from '../host-state/knotportd-windows-host-preparation'
import {
  isWslKnotportdHostTarget,
  type KnotportdHostTarget,
  type KnotportdHostTransport
} from './knotportd-host-transport'
import {
  decideKnotportdMachineHome,
  knotportdMachineDataRoot,
  knotportdMachineHomeDir,
  knotportdMachineHomeProbeCommand,
  knotportdMachineOwnershipUnresolvedMessage,
  parseKnotportdMachineHomeProbe
} from '../host-state/knotportd-machine-home'
import {
  knotportdMachineClaimCommand,
  readKnotportdMachineClaimAnswer
} from '../host-state/knotportd-machine-claim-command'
import {
  execKnotportdRemote,
  type KnotportdRemoteExecTarget
} from './knotportd-remote-runtime-control'
import { readRemoteHomeCommand } from '../../ssh/remote-exec/ssh-remote-commands'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import {
  isWindowsRemoteHost,
  joinRemotePath,
  normalizeRemoteHome,
  validateRemoteHome,
  type RemoteHostPlatform
} from '../../ssh/remote-host/ssh-remote-platform'
import { detectRemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform-detection'
import { KnotportdHostUnsupportedError } from '../../knotportd/diagnostics/knotportd-host-unavailable'
import { rememberSshHostPlatform } from '../../ssh/remote-host/ssh-host-platform-memo'

/** Default SSH generic retains compatibility with lifecycle consumers requiring SSH-only fields. */
export type KnotportdRemoteContext<Target extends KnotportdHostTarget = SshTarget> = {
  activationRecord: KnotportdActivationRecord
  /** Select a compatible runtime when host glibc is below the default pin's floor. */
  serverTarget: NodeRuntimeTarget
  connection: KnotportdHostTransport
  host: RemoteHostPlatform
  /** Login or machine-specific home for shared-home isolation; userDataDir must follow the same owner. */
  remoteHome: string
  target: Target
  userDataDir: string
}

export async function resolveKnotportdRemoteContext<Target extends KnotportdHostTarget = SshTarget>(
  target: Target,
  connection: KnotportdHostTransport,
  signal?: AbortSignal,
  detectedHost?: RemoteHostPlatform,
  /**
   * Facts the caller already read on this host. `loginHome` serves only login-home placement;
   * `firstLibcProbeOutput` answers the libc probe's first command, whose fallbacks still run.
   */
  known: {
    loginHome?: string
    firstLibcProbeOutput?: string
    /** Replaces the plain activation record read; WSL reads its connect snapshot here. */
    readActivationRecord?: (
      target: KnotportdRemoteExecTarget & { remoteHome: string; userDataDir: string }
    ) => Promise<KnotportdActivationRecord>
  } = {}
): Promise<KnotportdRemoteContext<Target>> {
  const host = detectedHost ?? (await detectRemoteHostPlatform(connection, { signal }))
  if (!host) {
    throw new KnotportdHostUnsupportedError(
      isWslKnotportdHostTarget(target)
        ? 'Knotport’s server doesn’t support this WSL distro’s platform. Use an x64 or arm64 Linux distro.'
        : 'Knotport’s server doesn’t support this SSH host’s platform.'
    )
  }
  const remote = { conn: connection, host, signal }
  const { knotportdHome: remoteHome, userDataDir } = await resolveKnotportdMachineHome(
    remote,
    !isWslKnotportdHostTarget(target),
    known.loginHome
  )
  let firstLibcProbeOutput = known.firstLibcProbeOutput
  const serverTarget = await resolveKnotportdRuntimeTarget({
    conn: connection,
    host,
    signal,
    ...(firstLibcProbeOutput === undefined
      ? {}
      : {
          exec: async (command: string) => {
            if (command === LINUX_LIBC_FIRST_PROBE && firstLibcProbeOutput !== undefined) {
              const output = firstLibcProbeOutput
              firstLibcProbeOutput = undefined
              return output
            }
            // The fallbacks run exactly as the default exec would.
            return execCommand(connection, command, { signal })
          }
        })
  })
  if (!isWslKnotportdHostTarget(target)) {
    rememberSshHostPlatform(target.id, host, serverTarget)
  }
  if (isWindowsRemoteHost(host)) {
    // Prepare pinned Node before even reading activation state on Windows.
    await prepareWindowsKnotportdHost({
      conn: connection,
      host,
      remoteHome,
      serverTarget,
      signal
    })
  }
  const activationRecord = await (known.readActivationRecord ?? readKnotportdActivationRecord)({
    ...remote,
    remoteHome,
    userDataDir
  })
  return {
    activationRecord,
    serverTarget,
    connection,
    host,
    remoteHome,
    target,
    userDataDir
  }
}

/** Resolve per-machine state for shared POSIX homes; Windows and WSL retain login-home placement. */
export async function resolveKnotportdMachineHome(
  remote: KnotportdRemoteExecTarget,
  keyByMachine: boolean,
  knownLoginHome?: string
): Promise<{ loginHome: string; knotportdHome: string; userDataDir: string }> {
  const { host } = remote
  if (!keyByMachine || isWindowsRemoteHost(host)) {
    const loginHome = normalizeRemoteHome(
      knownLoginHome ?? (await execKnotportdRemote(remote, readRemoteHomeCommand(host))),
      host
    )
    if (!validateRemoteHome(loginHome, host)) {
      throw new Error(`Remote home is not a valid path: ${loginHome.slice(0, 100)}`)
    }
    return {
      loginHome,
      knotportdHome: loginHome,
      userDataDir: joinRemotePath(host, loginHome, '.knotport')
    }
  }
  const probe = parseKnotportdMachineHomeProbe(
    await execKnotportdRemote(remote, knotportdMachineHomeProbeCommand(host)),
    host
  )
  const { loginHome } = probe
  let decision = decideKnotportdMachineHome(probe, host)
  if (decision.kind === 'unresolved') {
    throw new Error(
      knotportdMachineOwnershipUnresolvedMessage(
        decision.machineKey,
        probe.identity?.hostname ?? null,
        decision.cause
      )
    )
  }
  if (decision.kind === 'claim') {
    const won = readKnotportdMachineClaimAnswer(
      await execKnotportdRemote(
        remote,
        knotportdMachineClaimCommand(host, loginHome, decision.machineKey)
      )
    )
    if (won.state !== 'present') {
      throw new Error(won.message)
    }
    decision =
      won.machineKey === decision.machineKey
        ? { kind: 'login-home' }
        : { kind: 'machine-home', machineKey: decision.machineKey }
  }
  if (decision.kind === 'login-home') {
    return {
      loginHome,
      knotportdHome: loginHome,
      userDataDir: joinRemotePath(host, loginHome, '.knotport')
    }
  }
  const knotportdHome = knotportdMachineHomeDir(host, loginHome, decision.machineKey)
  await execKnotportdRemote(remote, `umask 077; mkdir -p ${quotePosixShell(knotportdHome)}`)
  return {
    loginHome,
    knotportdHome,
    userDataDir: knotportdMachineDataRoot(host, loginHome, decision.machineKey)
  }
}
