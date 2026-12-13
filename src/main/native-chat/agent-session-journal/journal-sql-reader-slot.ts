import type { JournalForkPreparationInput } from './journal-fork-preparation'
import {
  prepareJournalSqlConversionReader,
  prepareJournalSqlForkReader,
  type JournalSqlConversionReader,
  type JournalSqlForkReader
} from './journal-sql-reader-reservations'
import { JournalReaderRunningRecord } from './journal-sql-reader-running'

import { spawnJournalSqlReader, type JournalSqlReaderWorker } from './journal-sql-reader-spawn'

import { AgentSessionJournalError } from './writing/journal-write-guards'
import {
  abortSignalReason,
  waitForPromiseWithSignal
} from '../../../shared/concurrency/abort-signal-reason'
import {
  claimJournalReaderRecord,
  journalReaderThreadId,
  releaseJournalReaderRecord
} from './journal-sql-reader-requests'

import type {
  JournalSqlReaderOperation,
  JournalSqlReaderReply,
  JournalSqlReaderRequest,
  JournalSqlReaderResult
} from './journal-sql-reader-protocol'

import {
  JournalReaderAdmission,
  journalReaderOperationAdmitted,
  type JournalReaderTicket
} from './journal-sql-reader-admission'
import type {
  JournalReaderReplyCredit,
  JournalReaderReplyCreditClaim
} from './journal-sql-reader-reply-credit'
import {
  armReaderStartupTimeout,
  dispatchJournalReaderReply,
  JOURNAL_SQL_READER_OPEN_TIMEOUT_MS,
  JournalSqlReaderOpenTimeoutError,
  readerSlotPreSendError,
  waitForReaderExitWithGrace
} from './journal-sql-reader-open-timeout'

export { JOURNAL_SQL_READER_OPEN_TIMEOUT_MS, JournalSqlReaderOpenTimeoutError }

export type ReaderSlotOptions = { openTimeoutMs?: number; onFailed?: (slot: ReaderSlot) => void }

export class ReaderSlot {
  private readonly worker: JournalSqlReaderWorker
  private nextId = 0
  private readonly pending = new Map<
    number,
    {
      operation: JournalSqlReaderOperation
      chat?: string | null
      resolve: (response: JournalSqlReaderResult, release?: () => void) => void
      reject: (error: Error) => void
    }
  >()
  private readonly running: JournalReaderRunningRecord
  failed = false
  private failure?: Error
  private opened = false
  private conversions = 0
  private readonly ready = Promise.withResolvers<void>()
  private readonly exited = Promise.withResolvers<void>()
  private closing?: Promise<void>
  private readonly clearStartupTimer: () => void
  private readonly onFailed?: (slot: ReaderSlot) => void
  private readonly credit: JournalReaderReplyCreditClaim | undefined

  /** `unreleasedBytes`: relayed by a hosted reader, not yet released; in-process ones use credit. */
  admissionStats() {
    return { ...this.admission.stats(), unreleasedBytes: this.worker.unreleasedBytes ?? 0 }
  }

  get pendingCount(): number {
    return this.pending.size + this.conversions
  }

  get isReady(): boolean {
    return this.opened
  }

  get retired(): boolean {
    return this.failed || this.closing !== undefined
  }

  constructor(
    filename: string,
    originalFilename: string,
    workerPath: string,
    private readonly admission = new JournalReaderAdmission(Infinity),
    replyCredit?: JournalReaderReplyCredit,
    options: ReaderSlotOptions = {}
  ) {
    const openTimeoutMs = options.openTimeoutMs ?? JOURNAL_SQL_READER_OPEN_TIMEOUT_MS
    this.onFailed = options.onFailed
    this.credit = replyCredit?.claim()
    try {
      this.worker = spawnJournalSqlReader(
        workerPath,
        { filename, originalFilename },
        this.credit && { replyCredit: this.credit.grant }
      )
    } catch (error) {
      this.credit?.retire()
      throw error
    }
    this.running = new JournalReaderRunningRecord(claimJournalReaderRecord(this))
    this.clearStartupTimer = armReaderStartupTimeout(openTimeoutMs, (timeoutError) => {
      this.fail(timeoutError)
      void this.close().catch(() => {})
    })
    void this.ready.promise.finally(() => this.clearStartupTimer()).catch(() => {})
    // A hosted reader's release frees its relay budget; anything no caller takes frees it at once.
    this.worker.on('message', (reply: JournalSqlReaderReply, release?: () => void) =>
      dispatchJournalReaderReply(reply, release, {
        onReady: () => {
          this.opened = true
          this.clearStartupTimer()
          this.ready.resolve()
          this.recordRunning()
          if (this.pending.size === 0) {
            this.worker.unref()
          }
        },
        onCreditWaitExpired: () => this.admission.creditWaitExpired(),
        takePending: (id) => {
          const entry = this.pending.get(id)
          this.deletePending(id)
          return entry
        },
        onFatal: (error) => this.fail(error),
        releaseCredit: (bytes) => this.credit?.release(bytes)
      })
    )
    this.worker.on('error', (error) => this.fail(error))
    this.worker.once('exit', (code) => {
      if (!this.closing) {
        this.fail(new Error(`journal SQL reader exited (${code})`))
      }
      this.credit?.retire()
      this.exited.resolve()
    })
  }

  prepareFork(
    input: JournalForkPreparationInput,
    release: () => void
  ): Promise<JournalSqlForkReader> {
    return prepareJournalSqlForkReader(this, (op) => this.send(op), input, release)
  }

  prepareConversion(sessionId: string): Promise<JournalSqlConversionReader | null> {
    this.conversions++
    return prepareJournalSqlConversionReader(
      this,
      (op) => this.send(op),
      sessionId,
      () => {
        this.conversions--
      }
    )
  }

  runsOn(workers: readonly unknown[]): boolean {
    return workers.includes(this.worker)
  }
  /** `chat` names a reservation step's chat, which its operation doesn't carry. */
  request(
    operation: JournalSqlReaderOperation,
    options: { signal?: AbortSignal; chat?: string | null } = {}
  ): Promise<JournalSqlReaderResult> {
    return this.send(operation, options).result
  }

  private send(
    operation: JournalSqlReaderOperation,
    { signal, chat }: { signal?: AbortSignal; chat?: string | null } = {}
  ): { id: number; result: Promise<JournalSqlReaderResult> } {
    const id = ++this.nextId
    const closedError = readerSlotPreSendError(
      this.closing !== undefined,
      this.failed,
      this.failure,
      signal
    )
    if (closedError) {
      return { id, result: Promise.reject(closedError) }
    }
    this.worker.ref()
    const admits = journalReaderOperationAdmitted(operation)
    // A request rejected by slot failure or close leaves the admission queue at once.
    const settled = new AbortController()
    const admissionSignal = signal ? AbortSignal.any([signal, settled.signal]) : settled.signal
    const result = new Promise<JournalSqlReaderResult>((resolve, reject) => {
      let ticket: JournalReaderTicket | undefined
      let posted = false
      let abandoned = false
      const onAbort = () => {
        const entry = this.pending.get(id)
        if (!entry) {
          return
        }
        if (!posted) {
          this.deletePending(id)
          entry.reject(abortSignalReason(signal!))
        } else {
          // Keep pending/admission accounting until the worker replies, while releasing the caller now.
          abandoned = true
          reject(abortSignalReason(signal!))
        }
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      const done = (reply: JournalSqlReaderResult, release?: () => void) => {
        ticket?.consumed()
        release?.()
        this.credit?.release(reply.bytes ?? 0)
      }
      this.pending.set(id, {
        operation,
        chat,
        resolve: (reply, release) => {
          signal?.removeEventListener('abort', onAbort)
          ticket?.received(reply.bytes ?? 0)
          if (abandoned) {
            done(reply, release)
          } else {
            resolve(reply)
            // Credit returns once the awaiting caller has taken the reply.
            queueMicrotask(() => done(reply, release))
          }
        },
        reject: (error) => {
          signal?.removeEventListener('abort', onAbort)
          ticket?.consumed()
          settled.abort(error)
          if (!abandoned) {
            reject(error)
          }
        }
      })
      this.recordRunning()
      // A read withdrawn while its reader is still opening leaves at once.
      void waitForPromiseWithSignal(this.ready.promise, admits ? signal : undefined)
        .then(async () => {
          if (!admits || !this.pending.has(id)) {
            return
          }
          const granted = await this.admission.admit(admissionSignal)
          if (!this.pending.has(id)) {
            granted.consumed()
            return
          }
          ticket = granted
        })
        .then(() => {
          if (this.pending.has(id)) {
            posted = true
            this.worker.postMessage({ id, operation } satisfies JournalSqlReaderRequest)
          }
        })
        .catch((error: unknown) => {
          ticket?.consumed()
          this.deletePending(id)
          reject(error)
        })
    })
    return { id, result }
  }

  close(): Promise<void> {
    this.clearStartupTimer()
    releaseJournalReaderRecord(this)
    this.running.release()
    return (this.closing ??= Promise.resolve()
      .then(() => {
        const error = new AgentSessionJournalError('journal_closed', 'journal SQL reader is closed')
        this.ready.reject(error)
        this.rejectPending(error)
        return this.worker.terminate()
      })
      .catch(() => {})
      .then(() => waitForReaderExitWithGrace(this.exited.promise)))
  }

  private fail(error: Error): void {
    if (this.closing) {
      return
    }
    this.clearStartupTimer()
    const firstFailure = !this.failed
    this.failed = true
    this.failure ??= error
    this.ready.reject(error)
    this.rejectPending(error)
    if (firstFailure) {
      this.onFailed?.(this)
    }
  }

  private rejectPending(error: Error): void {
    for (const pending of this.pending.values()) {
      pending.reject(error)
    }
    this.pending.clear()
    this.recordRunning()
  }

  private deletePending(id: number): void {
    this.pending.delete(id)
    this.recordRunning()
    if (this.pending.size === 0) {
      this.worker.unref()
    }
  }

  private recordRunning(): void {
    this.running.update(this.pending, this.nextId, journalReaderThreadId(this.worker))
  }
}
