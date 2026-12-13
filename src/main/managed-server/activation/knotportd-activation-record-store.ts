// Unreadable activation records must fail closed; treating them as absent could overwrite a live install and its rollback target.
import type { KnotportdHostTransport } from '../install/knotportd-host-transport'
import { RELAY_REMOTE_DIR } from '../install/remote-install-root'
import {
  KNOTPORTD_ACTIVATION_FILENAME,
  emptyKnotportdActivationRecord,
  parseKnotportdActivationRecord,
  parseKnotportdActivationRecordStrict,
  serializeKnotportdActivationRecord,
  type KnotportdActivationReadResult,
  type KnotportdActivationRecord
} from './knotportd-activation-record'
import { joinRemotePath, type RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'
import {
  readBoundedKnotportdRemoteRecord,
  writeAtomicKnotportdRemoteRecord
} from '../install/knotportd-remote-record-file'

const KNOTPORTD_ACTIVATION_RECORD_MAX_BYTES = 64 * 1024

type ActivationRecordTarget = {
  conn: KnotportdHostTransport
  host: RemoteHostPlatform
  remoteHome: string
  signal?: AbortSignal
}

export function knotportdActivationPath(host: RemoteHostPlatform, remoteHome: string): string {
  return joinRemotePath(host, remoteHome, RELAY_REMOTE_DIR, KNOTPORTD_ACTIVATION_FILENAME)
}

async function readActivationRecordState(
  options: ActivationRecordTarget
): Promise<KnotportdActivationReadResult> {
  const read = await readBoundedKnotportdRemoteRecord(
    options,
    knotportdActivationPath(options.host, options.remoteHome),
    KNOTPORTD_ACTIVATION_RECORD_MAX_BYTES
  )
  return read.state === 'absent' ? read : parseKnotportdActivationRecord(read.raw)
}

export async function readKnotportdActivationRecord(
  options: ActivationRecordTarget
): Promise<KnotportdActivationRecord> {
  const parsed = await readActivationRecordState(options)
  if (parsed.state === 'ok') {
    return parsed.record
  }
  if (parsed.state === 'unreadable') {
    throw new Error(`Cannot read this host's knotportd activation record: ${parsed.reason}`)
  }
  return emptyKnotportdActivationRecord()
}

/** For a supervisor boot: only a missing file or an explicit null means nothing is active. */
export async function readKnotportdActivationRecordStrict(
  options: ActivationRecordTarget
): Promise<KnotportdActivationRecord> {
  const path = knotportdActivationPath(options.host, options.remoteHome)
  const read = await readBoundedKnotportdRemoteRecord(
    options,
    path,
    KNOTPORTD_ACTIVATION_RECORD_MAX_BYTES
  )
  if (read.state === 'absent') {
    return emptyKnotportdActivationRecord()
  }
  const parsed = parseKnotportdActivationRecordStrict(read.raw)
  if (parsed.state !== 'ok') {
    throw new Error(
      `The activation record at ${path} is malformed (${parsed.state === 'absent' ? 'empty' : parsed.reason}).`
    )
  }
  return parsed.record
}

/** Refuse replacement of unreadable records, including schemas written by newer clients. */
export async function writeKnotportdActivationRecord(
  options: ActivationRecordTarget,
  record: KnotportdActivationRecord
): Promise<void> {
  const existing = await readActivationRecordState(options)
  if (existing.state === 'unreadable') {
    throw new Error(
      `Refusing to overwrite this host's knotportd activation record: ${existing.reason}`
    )
  }
  await writeAtomicKnotportdRemoteRecord(
    options,
    knotportdActivationPath(options.host, options.remoteHome),
    serializeKnotportdActivationRecord(record)
  )
}
