import {
  knotportdActivationTransactionPath,
  parseKnotportdActivationTransaction,
  serializeKnotportdActivationTransaction,
  type KnotportdActivationTransaction
} from './knotportd-activation-transaction'
import {
  readBoundedKnotportdRemoteRecord,
  writeAtomicKnotportdRemoteRecord
} from '../install/knotportd-remote-record-file'
import type { KnotportdRemoteExecTarget } from '../install/knotportd-remote-runtime-control'
import { currentKnotportdFence } from './knotportd-activation-fence-scope'

const KNOTPORTD_ACTIVATION_TRANSACTION_MAX_BYTES = 64 * 1024

type KnotportdActivationTransactionStoreOptions = KnotportdRemoteExecTarget & { remoteHome: string }

/** Only verified absence returns null; unreadable journals retain the fence. */
export async function readKnotportdActivationTransaction(
  options: KnotportdActivationTransactionStoreOptions
): Promise<KnotportdActivationTransaction | null> {
  const read = await readBoundedKnotportdRemoteRecord(
    options,
    knotportdActivationTransactionPath(options.host, options.remoteHome),
    KNOTPORTD_ACTIVATION_TRANSACTION_MAX_BYTES
  )
  const parsed = parseKnotportdActivationTransaction(read.state === 'present' ? read.raw : null)
  if (parsed.state === 'unreadable') {
    throw new Error(`Cannot read this host's knotportd activation transaction: ${parsed.reason}`)
  }
  return parsed.state === 'ok' ? parsed.transaction : null
}

/** Stamp each write with its fence generation so release cannot delete another holder's journal. */
export function writeKnotportdActivationTransaction(
  options: KnotportdActivationTransactionStoreOptions,
  transaction: KnotportdActivationTransaction
): Promise<void> {
  const fenceToken = currentKnotportdFence()?.token
  return writeAtomicKnotportdRemoteRecord(
    options,
    knotportdActivationTransactionPath(options.host, options.remoteHome),
    serializeKnotportdActivationTransaction(
      fenceToken ? { ...transaction, fenceToken } : transaction
    )
  )
}
