import { abortSignalReason } from '../../../shared/concurrency/abort-signal-reason'
import { restoreJournalSqlFailure } from './journal-sql-failure'
import type { JournalSqlReaderReply, JournalSqlReaderResult } from './journal-sql-reader-protocol'
import { AgentSessionJournalError } from './writing/journal-write-guards'

export function readerSlotPreSendError(
  closing: boolean,
  failed: boolean,
  failure: Error | undefined,
  signal: AbortSignal | undefined
): Error | null {
  if (closing) {
    return new AgentSessionJournalError('journal_closed', 'journal SQL reader is closed')
  }
  if (failed) {
    return failure ?? new Error('journal SQL reader failed')
  }
  return signal?.aborted ? abortSignalReason(signal) : null
}

export function armReaderStartupTimeout(
  timeoutMs: number,
  onTimeout: (error: JournalSqlReaderOpenTimeoutError) => void
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined = setTimeout(() => {
    timer = undefined
    onTimeout(new JournalSqlReaderOpenTimeoutError(timeoutMs))
  }, timeoutMs)
  return () => {
    if (timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
    }
  }
}

/** Headroom for utility-host ready fallback + worker V8 boot + SQLite busy open under heavy CPU load. */
export const JOURNAL_SQL_READER_OPEN_TIMEOUT_MS = 25_000
const READER_CLOSE_EXIT_GRACE_MS = 5_000

export class JournalSqlReaderOpenTimeoutError extends Error {
  override readonly name = 'JournalSqlReaderOpenTimeoutError'

  constructor(timeoutMs: number) {
    super(`journal SQL reader did not open within ${timeoutMs} ms`)
  }
}

export type ReaderReplyDispatchTarget = {
  onReady: () => void
  onCreditWaitExpired: () => void
  takePending: (id: number) =>
    | {
        resolve: (reply: JournalSqlReaderResult, release?: () => void) => void
        reject: (e: Error) => void
      }
    | undefined
  onFatal: (error: Error) => void
  releaseCredit: (bytes: number) => void
}

export function dispatchJournalReaderReply(
  reply: JournalSqlReaderReply,
  release: (() => void) | undefined,
  target: ReaderReplyDispatchTarget
): void {
  if (reply.type === 'ready') {
    release?.()
    target.onReady()
    return
  }
  if (reply.creditWaitExpired) {
    target.onCreditWaitExpired()
  }
  const pending = reply.id === undefined ? undefined : target.takePending(reply.id)
  if (reply.type === 'failed') {
    release?.()
    const error = restoreJournalSqlFailure(reply.error)
    pending?.reject(error)
    if (reply.id === undefined) {
      target.onFatal(error)
    }
  } else if (pending) {
    pending.resolve(reply, release)
  } else {
    release?.()
    if (reply.bytes !== undefined) {
      target.releaseCredit(reply.bytes)
    }
  }
}

/** Bounds close waiting so a wedged hosted worker cannot stall pool retirement forever. */
export function waitForReaderExitWithGrace(
  exited: Promise<void>,
  graceMs = READER_CLOSE_EXIT_GRACE_MS
): Promise<void> {
  let graceTimer: ReturnType<typeof setTimeout> | undefined
  const grace = new Promise<void>((resolve) => {
    graceTimer = setTimeout(resolve, graceMs)
    graceTimer.unref?.()
  })
  return Promise.race([exited, grace]).finally(() => {
    if (graceTimer !== undefined) {
      clearTimeout(graceTimer)
    }
  })
}
