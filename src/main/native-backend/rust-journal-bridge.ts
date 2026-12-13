import { isRustJournalEnabled } from './rust-backend-flags'
import { isRustDaemonRunning } from './rust-daemon-client'
import {
  requestRustJournalClose,
  requestRustJournalPromote,
  requestRustJournalReadPage,
  requestRustJournalWriteBatch
} from './rust-daemon-rpc'
import type {
  RustDaemonRequestOptions,
  RustJournalPage,
  RustJournalWriteReceipt,
  RustJournalWriteStep
} from './rust-daemon-types'

export type RustJournalBatchWriteInput = {
  dbPath: string
  sessionId: string
  workspaceId?: string
  epoch: string
  urgent?: boolean
  savedAt?: number
  steps: readonly RustJournalWriteStep[]
}

export type RustJournalPageReadInput = {
  dbPath: string
  sessionId: string
  epoch: string
  afterOrdinal?: number | null
  limit: number
}

export function tryRustJournalWriteBatch(
  input: RustJournalBatchWriteInput,
  options?: RustDaemonRequestOptions
): Promise<RustJournalWriteReceipt | null> {
  if (!isRustJournalEnabled() || options?.signal?.aborted) {
    return Promise.resolve(null)
  }
  return requestRustJournalWriteBatch(input, options)
}

export function tryRustJournalReadPage(
  input: RustJournalPageReadInput,
  options?: RustDaemonRequestOptions
): Promise<RustJournalPage | null> {
  if (!isRustJournalEnabled() || options?.signal?.aborted) {
    return Promise.resolve(null)
  }
  return requestRustJournalReadPage(input, options)
}

export function tryRustJournalPromote(
  dbPath: string,
  sessionId: string,
  options?: RustDaemonRequestOptions
): Promise<{ promoted: number } | null> {
  if (!isRustJournalEnabled() || !isRustDaemonRunning() || options?.signal?.aborted) {
    return Promise.resolve(null)
  }
  return requestRustJournalPromote(dbPath, sessionId, options)
}

export async function closeRustJournalStore(
  dbPath: string,
  options?: RustDaemonRequestOptions
): Promise<void> {
  if (!isRustDaemonRunning()) {
    return
  }
  await requestRustJournalClose(dbPath, options).catch(() => null)
}
