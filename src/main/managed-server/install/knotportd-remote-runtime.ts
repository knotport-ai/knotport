import {
  KNOTPORTD_BUILD_TARGET_FILENAME,
  KNOTPORTD_LAUNCHER_FILENAME,
  KNOTPORTD_SERVER_ENTRY_FILENAME,
  KNOTPORTD_NODE_RUNTIME_DIR_PREFIX,
  KNOTPORTD_NODE_RUNTIME_MARKER_FILENAME,
  KNOTPORTD_NODE_RUNTIME_POSIX_EXECUTABLE,
  KNOTPORTD_RUNTIMES_DIRNAME,
  knotportdBunRuntimeFilename
} from '../../../shared/remote-runtime/knotportd-distribution/knotportd-artifacts'
import { KNOTPORTD_STANDALONE_POSIX_EXECUTABLE } from '../../../shared/remote-runtime/knotportd-distribution/knotportd-standalone-executable'
import { assertPosixKnotportdHost } from './knotportd-remote-host-support'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import { joinRemotePath, type RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'

// Assign the long slot path once to reduce command size on the wire.
function assignKnotportdSlot(directory: string): string {
  return `knotportd_slot=${quotePosixShell(directory.replace(/\/+$/, ''))}; `
}

// Rollback must still accept legacy single-entry slots; standalone binaries need no script entry.
export function selectKnotportdSlotEntryCommand(
  host: RemoteHostPlatform,
  directory: string
): string {
  assertPosixKnotportdHost(host)
  const standalone = `"$knotportd_slot"/${quotePosixShell(KNOTPORTD_STANDALONE_POSIX_EXECUTABLE)}`
  const server = `"$knotportd_slot"/${quotePosixShell(KNOTPORTD_SERVER_ENTRY_FILENAME)}`
  const launcher = `"$knotportd_slot"/${quotePosixShell(KNOTPORTD_LAUNCHER_FILENAME)}`
  return (
    `${assignKnotportdSlot(directory)}` +
    `if [ -x ${standalone} ]; then knotportd_entry=; ` +
    `elif [ -f ${server} ]; then knotportd_entry=${server}; else knotportd_entry=${launcher}; fi`
  )
}

/** Set $knotportd_runtime or exit 78; callers decide what an absent marker means. */
export function knotportdNodeSlotRuntimeCommand(
  host: RemoteHostPlatform,
  directory: string
): string {
  assertPosixKnotportdHost(host)
  const nodeMarker = `"$knotportd_slot"/${quotePosixShell(KNOTPORTD_NODE_RUNTIME_MARKER_FILENAME)}`
  const nodeRuntimePrefix = `"\${knotportd_slot%/*}"/${quotePosixShell(
    `${KNOTPORTD_RUNTIMES_DIRNAME}/${KNOTPORTD_NODE_RUNTIME_DIR_PREFIX}`
  )}`
  const nodeExecutable = quotePosixShell(`/${KNOTPORTD_NODE_RUNTIME_POSIX_EXECUTABLE}`)
  return (
    `${assignKnotportdSlot(directory)}knotportd_node_sha=$(cat ${nodeMarker}) || exit 78; ` +
    // The digest becomes a path segment; reject non-SHA256 values.
    // Leading ( keeps the case pattern parseable inside command substitution.
    'case "$knotportd_node_sha" in ("" | *[!0-9a-f]*) exit 78;; esac; ' +
    '[ "${#knotportd_node_sha}" -eq 64 ] || exit 78; ' +
    `knotportd_runtime=${nodeRuntimePrefix}"$knotportd_node_sha"${nodeExecutable}; ` +
    '[ -x "$knotportd_runtime" ] || exit 78; '
  )
}

/** Keeps address space small under RLIMIT_AS: undici's WASM memory otherwise reserves 4-9 GiB (#37538).
 * Caps any WASM memory in knotportd at 64 MiB. Pinned Node only: older host Node rejects the flag. */
const KNOTPORTD_PINNED_NODE_FLAGS = '--disable-wasm-trap-handler --wasm-max-mem-pages=1024'

/** Also sets $knotportd_runtime_flags. Legacy host Node fallback must never hide an incomplete Node or Bun slot. */
export function selectKnotportdSlotRuntimeCommand(
  host: RemoteHostPlatform,
  directory: string,
  legacyNodePath: string
): string {
  assertPosixKnotportdHost(host)
  const standalone = quotePosixShell(
    joinRemotePath(host, directory, KNOTPORTD_STANDALONE_POSIX_EXECUTABLE)
  )
  const nodeMarker = quotePosixShell(
    joinRemotePath(host, directory, KNOTPORTD_NODE_RUNTIME_MARKER_FILENAME)
  )
  const runtime = quotePosixShell(
    joinRemotePath(host, directory, knotportdBunRuntimeFilename(host.os))
  )
  const target = quotePosixShell(joinRemotePath(host, directory, KNOTPORTD_BUILD_TARGET_FILENAME))
  return (
    // One compound command: launch chains it with && after cd.
    `if [ -x ${standalone} ]; then knotportd_runtime=${standalone}; knotportd_runtime_flags=; ` +
    `elif [ -e ${nodeMarker} ]; then ${knotportdNodeSlotRuntimeCommand(host, directory)}` +
    `knotportd_runtime_flags=${quotePosixShell(KNOTPORTD_PINNED_NODE_FLAGS)}; ` +
    `elif [ -e ${target} ] || [ -e ${runtime} ]; then ` +
    `[ -x ${runtime} ] || exit 78; knotportd_runtime=${runtime}; knotportd_runtime_flags=; ` +
    `else knotportd_runtime=${quotePosixShell(legacyNodePath)}; knotportd_runtime_flags=; fi`
  )
}
