// Readiness and instance-lock records must agree before the slot's own build requests a stop.
import { randomUUID } from 'node:crypto'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import {
  selectKnotportdSlotEntryCommand,
  selectKnotportdSlotRuntimeCommand
} from '../install/knotportd-remote-runtime'
import { readWindowsKnotportdSlotEntry } from '../install/knotportd-remote-launch-windows'
import {
  parseKnotportdReadinessWaitOutput,
  readKnotportdReadinessNowCommand
} from '../install/knotportd-remote-readiness-wait'
import { execKnotportdRemote } from '../install/knotportd-remote-runtime-control'
import { readBoundedKnotportdRemoteRecord } from '../install/knotportd-remote-record-file'
import { knotportdSlotDir, type KnotportdSlotOptions } from '../activation/knotportd-recovery-slot'
import { isWindowsRemoteHost, joinRemotePath } from '../../ssh/remote-host/ssh-remote-platform'
import { isUnconfirmedSshCommandTermination } from '../../ssh/remote-exec/remote-exec-command'
import {
  knotportdWindowsNodeCommandLine,
  knotportdWindowsSlotOpCommand,
  readKnotportdWindowsEncodedAnswer
} from '../install/knotportd-remote-windows-node'
import { KNOTPORTD_WINDOWS_RUNTIME_MARKER } from '../host-state/knotportd-windows-host-script'
import { KNOTPORTD_LOCK_FILE_NAME } from '../../knotportd/instance-lock/knotportd-instance-lock'
import { parseKnotportdInstanceLockRecord } from '../../knotportd/instance-lock/knotportd-instance-lock-record'
import {
  KNOTPORTD_CANCEL_MANAGED_STOP_FLAG,
  KNOTPORTD_COMPLETE_MANAGED_STOP_FLAG,
  KNOTPORTD_MANAGED_STOP_REQUEST_FILE_FLAG,
  KNOTPORTD_STOP_REQUESTS_CAPABILITY,
  KnotportdManagedStopCancellationSchema,
  KnotportdManagedStopCompletionSchema,
  type KnotportdManagedStopCancellation,
  type KnotportdManagedStopCompletion,
  type KnotportdManagedStopContext,
  type KnotportdManagedStopRequest
} from '../../../shared/remote-runtime/knotportd-lifecycle/knotportd-stop-request'

const LOCK_RECORD_MAX_BYTES = 64 * 1024

export class KnotportdManagedStopDispatchExpiredError extends Error {
  constructor() {
    super('The admission fence went stale before the stop could be sent. Knotportd keeps serving.')
  }
}

export function createKnotportdManagedStopRequest(
  context: KnotportdManagedStopContext,
  transactionId: string,
  admissionDeadline?: number
): KnotportdManagedStopRequest {
  const request = { ...context, transactionId, retireIdleDaemon: true as const }
  return admissionDeadline === undefined
    ? { ...request, schemaVersion: 1 }
    : { ...request, schemaVersion: 2, admissionDeadline }
}

export type KnotportdManagedStopTarget =
  | { state: 'ready'; context: KnotportdManagedStopContext; fencedManagedStop: boolean }
  | { state: 'refused'; verdict: 'unverifiable'; code: string; reason: string }

function refused(code: string, reason: string): KnotportdManagedStopTarget {
  return { state: 'refused', verdict: 'unverifiable', code, reason }
}

export async function readRemoteKnotportdManagedStopTarget(
  options: KnotportdSlotOptions,
  version: string
): Promise<KnotportdManagedStopTarget> {
  const slotDir = knotportdSlotDir(options, version)
  const readiness = parseKnotportdReadinessWaitOutput(
    options.host,
    await execKnotportdRemote(options, readKnotportdReadinessNowCommand(options.host, slotDir))
  )
  if (readiness.state !== 'ready' || !readiness.readiness.health) {
    return refused(
      'knotportd_managed_stop_readiness_unverifiable',
      `knotportd ${version} has no readable readiness record, so the running instance is unknown.`
    )
  }
  const { health, runtimeId } = readiness.readiness
  if (health.stopRequests !== KNOTPORTD_STOP_REQUESTS_CAPABILITY) {
    return refused(
      'knotportd_managed_stop_unsupported',
      `knotportd ${version} predates managed stop requests; it can only be stopped by signal.`
    )
  }
  const lockPath = joinRemotePath(options.host, options.userDataDir, KNOTPORTD_LOCK_FILE_NAME)
  const lockRead = await readBoundedKnotportdRemoteRecord(options, lockPath, LOCK_RECORD_MAX_BYTES)
  const lock = lockRead.state === 'present' ? parseKnotportdInstanceLockRecord(lockRead.raw) : null
  if (!lock || lock.pid !== health.pid || !runtimeId) {
    return refused(
      'knotportd_managed_stop_instance_unverifiable',
      `The instance lock does not name the knotportd ${version} that published readiness.`
    )
  }
  return {
    state: 'ready',
    fencedManagedStop: health.fencedManagedStop === true,
    context: {
      version,
      runtimeId,
      instance: {
        pid: lock.pid,
        startedAtMs: lock.startedAtMs,
        // Newer slots use boot/start ticks to avoid wall-clock drift; older readers drop them.
        ...(lock.linuxStartTicks && lock.bootId
          ? { linuxStartTicks: lock.linuxStartTicks, bootId: lock.bootId }
          : {}),
        nonce: lock.nonce,
        lockPath
      }
    }
  }
}

export async function completeRemoteKnotportdManagedStop(
  options: KnotportdSlotOptions,
  request: KnotportdManagedStopRequest,
  stillFenced?: () => boolean
): Promise<KnotportdManagedStopCompletion> {
  const beforeDispatch =
    stillFenced &&
    (() => {
      if (!stillFenced()) {
        throw new KnotportdManagedStopDispatchExpiredError()
      }
    })
  return KnotportdManagedStopCompletionSchema.parse(
    await runSlotCommand(options, request, KNOTPORTD_COMPLETE_MANAGED_STOP_FLAG, beforeDispatch)
  )
}

export async function cancelRemoteKnotportdManagedStop(
  options: KnotportdSlotOptions,
  request: KnotportdManagedStopRequest
): Promise<KnotportdManagedStopCancellation> {
  return KnotportdManagedStopCancellationSchema.parse(
    await runSlotCommand(options, request, KNOTPORTD_CANCEL_MANAGED_STOP_FLAG)
  )
}

// The slot's own build owns its stop-request format.
async function runSlotCommand(
  options: KnotportdSlotOptions,
  request: KnotportdManagedStopRequest,
  flag: string,
  beforeDispatch?: () => void
): Promise<unknown> {
  const slotDir = knotportdSlotDir(options, request.version)
  const output = isWindowsRemoteHost(options.host)
    ? await runWindowsSlotCommand(options, slotDir, request, flag, beforeDispatch)
    : await execKnotportdRemote(
        options,
        `${selectKnotportdSlotRuntimeCommand(options.host, slotDir, options.nodePath)} && ` +
          `${selectKnotportdSlotEntryCommand(options.host, slotDir)}; ` +
          `unset BUN_BE_BUN BUN_OPTIONS; ` +
          `"$knotportd_runtime" \${knotportd_entry:+"$knotportd_entry"} ${flag} ${quotePosixShell(JSON.stringify(request))}`,
        options.signal,
        beforeDispatch
      )
  const line = output
    .trim()
    .split('\n')
    .findLast((candidate) => candidate.trim().startsWith('{'))
  if (!line) {
    throw new Error('knotportd managed stop command returned no verifiable answer')
  }
  const parsed: unknown = JSON.parse(line)
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error('knotportd managed stop command returned no verifiable answer')
  }
  if (!('transactionId' in parsed) || parsed.transactionId !== request.transactionId) {
    throw new Error('knotportd managed stop command answered another transaction')
  }
  if (
    request.schemaVersion === 2 &&
    (!('schemaVersion' in parsed) ||
      parsed.schemaVersion !== 2 ||
      !('admissionDeadline' in parsed) ||
      parsed.admissionDeadline !== request.admissionDeadline)
  ) {
    throw new Error('knotportd managed stop command did not confirm the admission deadline')
  }
  if (
    request.schemaVersion === 2 &&
    flag === KNOTPORTD_CANCEL_MANAGED_STOP_FLAG &&
    (!('outcome' in parsed) || (parsed.outcome !== 'canceled' && parsed.outcome !== 'dispatched'))
  ) {
    throw new Error('knotportd managed stop command did not confirm the stop decision')
  }
  return parsed
}

// Stage JSON on Windows to avoid two command-line quoting layers.
async function runWindowsSlotCommand(
  options: KnotportdSlotOptions,
  slotDir: string,
  request: KnotportdManagedStopRequest,
  flag: string,
  beforeDispatch?: () => void
): Promise<string> {
  const slotAnswer = await execKnotportdRemote(
    options,
    knotportdWindowsSlotOpCommand(options.host, slotDir, 'slot-runtime', [slotDir])
  )
  const runtime = readKnotportdWindowsEncodedAnswer(slotAnswer, KNOTPORTD_WINDOWS_RUNTIME_MARKER)
  if (!runtime) {
    throw new Error('The Windows host did not name the runtime this knotportd slot needs.')
  }
  const entry = readWindowsKnotportdSlotEntry(slotAnswer, options.host, slotDir)
  const staged = joinRemotePath(
    options.host,
    slotDir,
    `.knotportd-stop-command-${randomUUID()}.json`
  )
  let removeStaged = true
  try {
    await options.conn.writeFile(staged, JSON.stringify(request), {
      hostPlatform: options.host,
      signal: options.signal
    })
    return await execKnotportdRemote(
      options,
      knotportdWindowsNodeCommandLine(runtime, [
        ...(entry ? [entry] : []),
        flag,
        KNOTPORTD_MANAGED_STOP_REQUEST_FILE_FLAG,
        staged
      ]),
      options.signal,
      beforeDispatch
    )
  } catch (error) {
    // Unconfirmed commands may still be reading the staged request.
    removeStaged = !isUnconfirmedSshCommandTermination(error)
    throw error
  } finally {
    if (removeStaged) {
      await execKnotportdRemote(
        options,
        knotportdWindowsSlotOpCommand(options.host, slotDir, 'remove-file', [staged])
      ).catch(() => {})
    }
  }
}
