import { KNOTPORTD_LAUNCHER_FILENAME } from '../../../shared/remote-runtime/knotportd-distribution/knotportd-artifacts'
import { KNOTPORTD_BUILD_HASH_FILENAME } from '../../../shared/remote-runtime/knotportd-distribution/knotportd-build-identity'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import {
  execKnotportdRemote,
  type KnotportdRemoteExecTarget
} from './knotportd-remote-runtime-control'
import { knotportdWindowsSlotOpCommand } from './knotportd-remote-windows-node'
import { KNOTPORTD_BUILD_HASH_MARKER as BUILD_HASH_MARKER } from '../host-state/knotportd-windows-host-script'
import {
  isWindowsRemoteHost,
  joinRemotePath,
  type RemoteHostPlatform
} from '../../ssh/remote-host/ssh-remote-platform'

export async function readRemoteKnotportdBuildHash(
  target: KnotportdRemoteExecTarget,
  remoteInstallDir: string
): Promise<string> {
  const output = await execKnotportdRemote(
    target,
    remoteKnotportdBuildHashCommand(target.host, remoteInstallDir)
  )
  const match = output.match(new RegExp(`${BUILD_HASH_MARKER}\\s+([a-fA-F0-9]{16})`, 'u'))
  if (!match?.[1]) {
    throw new Error('Could not verify the installed knotportd build hash.')
  }
  return match[1].toLowerCase()
}

export function remoteKnotportdBuildHashCommand(
  host: RemoteHostPlatform,
  remoteInstallDir: string
): string {
  if (isWindowsRemoteHost(host)) {
    return knotportdWindowsSlotOpCommand(host, remoteInstallDir, 'build-hash', [
      joinRemotePath(host, remoteInstallDir, KNOTPORTD_LAUNCHER_FILENAME)
    ])
  }
  const buildHashPath = quotePosixShell(
    joinRemotePath(host, remoteInstallDir, KNOTPORTD_BUILD_HASH_FILENAME)
  )
  const standalonePath = quotePosixShell(joinRemotePath(host, remoteInstallDir, 'knotportd'))
  const path = quotePosixShell(joinRemotePath(host, remoteInstallDir, KNOTPORTD_LAUNCHER_FILENAME))
  // Prefer precomputed `.build-hash` for standalone Bun slots (avoids hashing a ~95 MB binary over SSH);
  // fall back to sha256sum/shasum on the launcher or standalone executable.
  return [
    `if [ -f ${standalonePath} ] && [ -r ${buildHashPath} ]; then`,
    `knotport_hash=$(tr -d '\\r\\n' < ${buildHashPath});`,
    `case "$knotport_hash" in [0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]) printf '%s %s\\n' ${quotePosixShell(BUILD_HASH_MARKER)} "$knotport_hash"; exit 0;; esac; fi;`,
    `if [ -f ${standalonePath} ] && [ -r ${standalonePath} ]; then knotport_target=${standalonePath};`,
    `elif [ -f ${path} ] && [ -r ${path} ]; then knotport_target=${path}; else exit 1; fi;`,
    `knotport_hash=$(if command -v sha256sum >/dev/null 2>&1; then sha256sum "$knotport_target" | awk '{print $1}';`,
    `elif command -v shasum >/dev/null 2>&1; then shasum -a 256 "$knotport_target" | awk '{print $1}'; fi);`,
    `case "$knotport_hash" in [0-9a-fA-F][0-9a-fA-F]*) printf '%s %.16s\\n' ${quotePosixShell(BUILD_HASH_MARKER)} "$knotport_hash";; esac`
  ].join(' ')
}
