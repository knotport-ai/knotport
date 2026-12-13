// Request shutdown without signaling; only kernel identity, owner change or PID absence proves exit.
import { setTimeout as delay } from 'node:timers/promises'
import { writeDurableSecureJsonFile } from '../../../../shared/secure-storage/secure-file'
import {
  KnotportdManagedStopRequestSchema,
  knotportdManagedStopRequestKey,
  type KnotportdManagedStopInstance,
  type KnotportdManagedStopRequest,
  type KnotportdManagedStopVerdict
} from '../../../../shared/remote-runtime/knotportd-lifecycle/knotportd-stop-request'
import {
  compareKnotportdProcessIdentity,
  recordedKnotportdProcessIncarnation,
  type KnotportdProcessIdentityReaders,
  type KnotportdRecordedIdentity
} from '../../instance-lock/knotportd-process-start-time'
import { getPsProcessIdentityAsync } from '../../../daemon/endpoint/identity/daemon-process-identity-query'
import {
  hasErrorCode,
  inspectProcessSignal
} from '../../../daemon/endpoint/identity/daemon-process-inspection'
import { persistKnotportdCompletedStopReceipt } from './knotportd-completed-stop-receipt'
import { readKnotportdManagedStopDecision } from './knotportd-managed-stop-decision'
import { withdrawKnotportdManagedStopRequest } from './knotportd-managed-stop-cancellation'
import {
  knotportdInstanceLockNames,
  knotportdManagedStopRequestPath,
  readKnotportdInstanceLockNaming,
  readKnotportdManagedStopRequest
} from './knotportd-managed-stop-request'
import {
  KNOTPORTD_STOP_COMPLETION_POLL_ATTEMPTS,
  KNOTPORTD_STOP_COMPLETION_POLL_MS
} from './knotportd-stop-deadlines'

type KnotportdProcessProbe = (pid: number) => 'alive' | 'missing' | 'unverifiable'

export type KnotportdManagedStopCompletionOptions = KnotportdProcessIdentityReaders & {
  probeProcess?: KnotportdProcessProbe
  sleep?: () => Promise<void>
  attempts?: number
  now?: () => Date
}

function defaultProbe(pid: number): ReturnType<KnotportdProcessProbe> {
  const signal = inspectProcessSignal(pid)
  // EPERM proves some process holds the PID; it cannot prove ours exited.
  return signal === 'occupied' ? 'alive' : signal === 'missing' ? 'missing' : 'unverifiable'
}

async function observeInstance(
  instance: KnotportdManagedStopInstance,
  recorded: KnotportdRecordedIdentity,
  options: KnotportdManagedStopCompletionOptions
): Promise<KnotportdManagedStopVerdict> {
  const probe = (options.probeProcess ?? defaultProbe)(instance.pid)
  if (probe !== 'alive') {
    return probe === 'missing' ? 'exited' : 'unverifiable'
  }
  // macOS reads start time by forking setuid ps: run it async so polls never block this loop.
  // Linux procfs, Windows kernel reads and recorded incarnations stay with the sync readers.
  const startedAtMs =
    process.platform !== 'darwin' ||
    options.startedAtMs ||
    recordedKnotportdProcessIncarnation(recorded)
      ? undefined
      : ((await getPsProcessIdentityAsync(instance.pid))?.startedAtMs ?? null)
  // Wall-clock drift alone cannot prove PID reuse.
  const identity = compareKnotportdProcessIdentity(
    instance.pid,
    recorded,
    startedAtMs === undefined ? options : { ...options, startedAtMs: () => startedAtMs }
  )
  return identity === 'differs' ? 'exited' : identity === 'unproven' ? 'unverifiable' : 'live'
}

/** Recover incarnation data from the lock for older clients that omit it. */
function recordedIdentity(instance: KnotportdManagedStopInstance): KnotportdRecordedIdentity {
  if (recordedKnotportdProcessIncarnation(instance)) {
    return instance
  }
  let record: KnotportdRecordedIdentity | null = null
  try {
    record = readKnotportdInstanceLockNaming(instance)
  } catch {
    return instance
  }
  if (!record) {
    return instance
  }
  return { ...instance, ...recordedKnotportdProcessIncarnation(record), identity: record.identity }
}

export async function completeKnotportdManagedStop(
  input: KnotportdManagedStopRequest,
  options: KnotportdManagedStopCompletionOptions = {}
): Promise<KnotportdManagedStopVerdict> {
  const request = KnotportdManagedStopRequestSchema.parse(input)
  const attempts = options.attempts ?? KNOTPORTD_STOP_COMPLETION_POLL_ATTEMPTS
  if (!Number.isSafeInteger(attempts) || attempts < 1 || attempts > 240) {
    throw new Error('knotportd_managed_stop_invalid_attempts')
  }
  const completed = (): 'exited' => {
    persistKnotportdCompletedStopReceipt(request, (options.now ?? (() => new Date()))())
    return 'exited'
  }
  const recorded = recordedIdentity(request.instance)
  let verdict = await observeInstance(request.instance, recorded, options)
  if (verdict !== 'live') {
    return verdict === 'exited' ? completed() : verdict
  }
  if (!lockStillNamesInstance(request.instance)) {
    // A live process that relinquished its lock is no longer ours to address.
    return 'unverifiable'
  }
  if (readKnotportdManagedStopDecision(request) === 'canceled') {
    return 'live'
  }
  const requestPath = knotportdManagedStopRequestPath(request.instance)
  if (!existingRequestMatches(requestPath, request)) {
    return 'unverifiable'
  }
  if (!writeDurableSecureJsonFile(requestPath, request)) {
    throw new Error('knotportd_managed_stop_request_permissions_unconfirmed')
  }
  // A cancel between the first check and write had no request file to remove.
  if (readKnotportdManagedStopDecision(request) === 'canceled') {
    withdrawKnotportdManagedStopRequest(request)
    return 'live'
  }
  for (let attempt = 0; attempt < attempts; attempt++) {
    await (options.sleep ?? (() => delay(KNOTPORTD_STOP_COMPLETION_POLL_MS)))()
    verdict = await observeInstance(request.instance, recorded, options)
    if (verdict !== 'live') {
      return verdict === 'exited' ? completed() : verdict
    }
  }
  return 'live'
}

function lockStillNamesInstance(instance: KnotportdManagedStopInstance): boolean {
  try {
    return knotportdInstanceLockNames(instance)
  } catch {
    return false
  }
}

function existingRequestMatches(path: string, request: KnotportdManagedStopRequest): boolean {
  try {
    return (
      knotportdManagedStopRequestKey(readKnotportdManagedStopRequest(path)) ===
      knotportdManagedStopRequestKey(request)
    )
  } catch (error) {
    return hasErrorCode(error, 'ENOENT')
  }
}
