import { createHash } from 'node:crypto'
import { lstatSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { readNodeFileSyncWithinLimit } from '../../../../shared/file-content/node-bounded-file-reader'
import {
  KNOTPORTD_MANAGED_STOP_REQUEST_MAX_BYTES,
  KNOTPORTD_MANAGED_STOP_REQUEST_PREFIX,
  KnotportdManagedStopRequestSchema,
  type KnotportdManagedStopContext,
  type KnotportdManagedStopInstance,
  type KnotportdManagedStopRequest
} from '../../../../shared/remote-runtime/knotportd-lifecycle/knotportd-stop-request'
import {
  readKnotportdInstanceLockRecord,
  type KnotportdLockRecord
} from '../../instance-lock/knotportd-instance-lock-record'

/** Nonce-scoped paths prevent requests from addressing a previous instance. */
export function knotportdManagedStopRequestPath(instance: KnotportdManagedStopInstance): string {
  const digest = createHash('sha256').update(instance.nonce).digest('hex')
  return join(dirname(instance.lockPath), `${KNOTPORTD_MANAGED_STOP_REQUEST_PREFIX}.${digest}`)
}

export function readKnotportdManagedStopRequest(path: string): KnotportdManagedStopRequest {
  if (!lstatSync(path).isFile()) {
    throw new Error('knotportd_managed_stop_request_not_regular_file')
  }
  const { buffer } = readNodeFileSyncWithinLimit(path, KNOTPORTD_MANAGED_STOP_REQUEST_MAX_BYTES)
  return KnotportdManagedStopRequestSchema.parse(JSON.parse(buffer.toString('utf8')))
}

function sameKnotportdManagedStopInstance(
  left: KnotportdManagedStopInstance,
  right: Pick<KnotportdManagedStopInstance, 'pid' | 'startedAtMs' | 'nonce'>
): boolean {
  return (
    left.pid === right.pid && left.startedAtMs === right.startedAtMs && left.nonce === right.nonce
  )
}

export function knotportdInstanceLockNames(instance: KnotportdManagedStopInstance): boolean {
  return readKnotportdInstanceLockNaming(instance) !== null
}

export function readKnotportdInstanceLockNaming(
  instance: KnotportdManagedStopInstance
): KnotportdLockRecord | null {
  if (!lstatSync(instance.lockPath).isFile()) {
    return null
  }
  const record = readKnotportdInstanceLockRecord(instance.lockPath)
  return record !== null && sameKnotportdManagedStopInstance(instance, record) ? record : null
}

export function validateKnotportdManagedStopRequest(
  context: KnotportdManagedStopContext,
  requestPath: string
): KnotportdManagedStopRequest {
  const request = readKnotportdManagedStopRequest(requestPath)
  if (
    request.version !== context.version ||
    request.runtimeId !== context.runtimeId ||
    // Windows clients and servers may use different separators for the same lock.
    resolve(request.instance.lockPath) !== resolve(context.instance.lockPath) ||
    !sameKnotportdManagedStopInstance(request.instance, context.instance)
  ) {
    throw new Error('knotportd_managed_stop_request_identity_mismatch')
  }
  if (!knotportdInstanceLockNames(context.instance)) {
    throw new Error('knotportd_managed_stop_instance_lock_changed')
  }
  return request
}
