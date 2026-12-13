import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { JournalSqlReaderPool } from './journal-sql-reader-pool'
import {
  JOURNAL_SQL_READER_OPEN_TIMEOUT_MS,
  JournalSqlReaderOpenTimeoutError
} from './journal-sql-reader-slot'
import * as readerSpawn from './journal-sql-reader-spawn'
import type { JournalSqlReaderRequest } from './journal-sql-reader-protocol'

type FakeWorker = EventEmitter & {
  terminated: boolean
  postMessage: (message: JournalSqlReaderRequest) => void
  ref: () => void
  unref: () => void
  terminate: () => Promise<number>
}

function createFakeWorker(options: {
  openImmediately: boolean
  rejectTerminate?: boolean
  onRequest?: (worker: FakeWorker, message: JournalSqlReaderRequest) => void
}): FakeWorker {
  const worker: FakeWorker = Object.assign(new EventEmitter(), {
    terminated: false,
    postMessage: (message: JournalSqlReaderRequest) => {
      options.onRequest?.(worker, message)
    },
    ref: () => {},
    unref: () => {},
    terminate: async () => {
      worker.terminated = true
      if (options.rejectTerminate) {
        throw new Error('terminate failed')
      }
      worker.emit('exit', 0)
      return 0
    }
  })
  if (options.openImmediately) {
    queueMicrotask(() => {
      if (!worker.terminated) {
        worker.emit('message', { type: 'ready' })
      }
    })
  }
  return worker
}

describe('JournalSqlReaderPool open timeout recovery', () => {
  const pools: JournalSqlReaderPool[] = []

  afterEach(async () => {
    for (const pool of pools.splice(0)) {
      await pool.close()
    }
    vi.restoreAllMocks()
  })

  it('uses a resilient default open timeout above 10s for heavy CPU load', () => {
    expect(JOURNAL_SQL_READER_OPEN_TIMEOUT_MS).toBeGreaterThan(10_000)
  })

  it('retires a timed-out reader slot cleanly and succeeds on the next read without poisoning', async () => {
    const workers: FakeWorker[] = []
    vi.spyOn(readerSpawn, 'spawnJournalSqlReader').mockImplementation(() => {
      const index = workers.length
      const worker = createFakeWorker({
        // First worker hangs during startup; second worker opens and answers reads.
        openImmediately: index > 0,
        rejectTerminate: index === 0,
        onRequest: (self, message) => {
          if (
            message.operation.kind === 'database' &&
            message.operation.operation.kind === 'epoch'
          ) {
            self.emit('message', {
              id: message.id,
              type: 'database',
              result: { kind: 'epoch', epoch: 'epoch-recovered' }
            })
          }
        }
      })
      workers.push(worker)
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: controlled EventEmitter stub for reader open timeout test.
      return worker as unknown as readerSpawn.JournalSqlReaderWorker
    })

    const pool = new JournalSqlReaderPool(
      '/tmp/domain.sqlite',
      '/tmp/legacy.sqlite',
      '/tmp/worker.js',
      undefined,
      undefined,
      undefined,
      40
    )
    pools.push(pool)

    // Concurrent reads during initial open share the opening slot instead of stampeding workers.
    const first = pool.database({ kind: 'epoch', sessionId: 'chat-1' })
    const second = pool.database({ kind: 'epoch', sessionId: 'chat-2' })
    expect(workers).toHaveLength(1)

    await expect(first).rejects.toBeInstanceOf(JournalSqlReaderOpenTimeoutError)
    await expect(second).rejects.toThrow('journal SQL reader did not open within 40 ms')
    expect(workers[0]!.terminated).toBe(true)

    // Subsequent read cleanly spawns a fresh reader and succeeds.
    const recovered = await pool.database({ kind: 'epoch', sessionId: 'chat-1' })
    expect(recovered).toEqual({ kind: 'epoch', epoch: 'epoch-recovered' })
    expect(workers).toHaveLength(2)
  })

  it('clears a timed-out conversion reader slot so subsequent conversion reads re-open cleanly', async () => {
    const workers: FakeWorker[] = []
    vi.spyOn(readerSpawn, 'spawnJournalSqlReader').mockImplementation(() => {
      const index = workers.length
      const worker = createFakeWorker({
        openImmediately: index > 0,
        onRequest: (self, message) => {
          if (message.operation.kind === 'conversion-storage') {
            self.emit('message', {
              id: message.id,
              type: 'conversion-storage',
              storage: { availableBytes: 1024, requiredBytes: 128 }
            })
          }
        }
      })
      workers.push(worker)
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: controlled EventEmitter stub for conversion reader timeout test.
      return worker as unknown as readerSpawn.JournalSqlReaderWorker
    })

    const pool = new JournalSqlReaderPool(
      '/tmp/domain.sqlite',
      '/tmp/legacy.sqlite',
      '/tmp/worker.js',
      undefined,
      undefined,
      undefined,
      40
    )
    pools.push(pool)

    await expect(pool.conversionStorage('chat-1')).rejects.toBeInstanceOf(
      JournalSqlReaderOpenTimeoutError
    )
    expect(workers[0]!.terminated).toBe(true)

    const storage = await pool.conversionStorage('chat-1')
    expect(storage).toEqual({ availableBytes: 1024, requiredBytes: 128 })
    expect(workers).toHaveLength(2)
  })
})
