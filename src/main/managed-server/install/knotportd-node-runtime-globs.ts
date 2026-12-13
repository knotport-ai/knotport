import {
  KNOTPORTD_NODE_RUNTIME_DIR_PREFIX,
  KNOTPORTD_NODE_RUNTIME_POSIX_EXECUTABLE,
  KNOTPORTD_RUNTIMES_DIRNAME
} from '../../../shared/remote-runtime/knotportd-distribution/knotportd-artifacts'
import { KNOTPORTD_STANDALONE_POSIX_EXECUTABLE } from '../../../shared/remote-runtime/knotportd-distribution/knotportd-standalone-executable'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import { RELAY_REMOTE_DIR } from './remote-install-root'
import { KNOTPORTD_MACHINE_HOMES_DIRNAME } from '../host-state/knotportd-machine-home'

/** POSIX shell glob words for knotportd's pinned Node runtimes; machine homes may hold other architectures, so callers must self-test each match. */
export function knotportdPosixNodeRuntimeGlobs(): [string, string] {
  const store = `${RELAY_REMOTE_DIR}/${KNOTPORTD_RUNTIMES_DIRNAME}/${KNOTPORTD_NODE_RUNTIME_DIR_PREFIX}`
  const executable = `/${KNOTPORTD_NODE_RUNTIME_POSIX_EXECUTABLE}`
  const machineStores = `${RELAY_REMOTE_DIR}/${KNOTPORTD_MACHINE_HOMES_DIRNAME}/`
  return [
    `"$HOME"/${quotePosixShell(store)}*${quotePosixShell(executable)}`,
    `"$HOME"/${quotePosixShell(machineStores)}*/${quotePosixShell(store)}*${quotePosixShell(executable)}`
  ]
}

/** POSIX shell glob words for installed standalone Bun `knotportd` slots (used by stdio bridge when no Node store is present). */
export function knotportdPosixStandaloneBinaryGlobs(): [string, string] {
  const base = `${RELAY_REMOTE_DIR}/`
  const executable = `/${KNOTPORTD_STANDALONE_POSIX_EXECUTABLE}`
  const machineStores = `${RELAY_REMOTE_DIR}/${KNOTPORTD_MACHINE_HOMES_DIRNAME}/`
  return [
    `"$HOME"/${quotePosixShell(base)}*${quotePosixShell(executable)}`,
    `"$HOME"/${quotePosixShell(machineStores)}*/${quotePosixShell(base)}*${quotePosixShell(executable)}`
  ]
}
