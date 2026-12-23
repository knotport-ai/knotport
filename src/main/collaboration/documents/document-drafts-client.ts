// Main's side of the drafts worker: every edit is committed with a full sync, so the SQL never
// runs on the thread that draws windows.
import {
  currentWorkerEntryLayout,
  resolveWorkerThreadEntryPath
} from '../../worker-threads/worker-thread-entry-path'
import { WorkerThreadRequestQueue } from '../../worker-threads/worker-thread-request-queue'
import { spawnWorkerThread } from '../../worker-threads/worker-thread-spawn'
import type { WorkerThreadFactory } from '../../worker-threads/worker-thread-transport'
import type {
  DocumentDraftsArgs,
  DocumentDraftsOperation,
  DocumentDraftsRequest,
  DocumentDraftsResponse,
  DocumentDraftsValue
} from './document-drafts-worker-protocol'

const OPERATION_TIMEOUT_MS = 10_000
const IDLE_TEARDOWN_MS = 60_000

const spawnDraftsWorker: WorkerThreadFactory = () =>
  spawnWorkerThread(
    resolveWorkerThreadEntryPath(
      currentWorkerEntryLayout(__dirname),
      'document-drafts-worker-entry.js'
    ),
    { name: 'knotport-document-drafts' }
  )

export class DocumentDraftsClient {
  private readonly queue: WorkerThreadRequestQueue<DocumentDraftsRequest, DocumentDraftsResponse>

  constructor(
    private readonly databasePath: () => string,
    factory: WorkerThreadFactory = spawnDraftsWorker
  ) {
    this.queue = new WorkerThreadRequestQueue({
      factory,
      idleTeardownMs: IDLE_TEARDOWN_MS,
      maxConsecutiveDeaths: 2,
      // A timed-out transaction can still be inside SQLite; never start a second worker beside it.
      awaitRetirement: true,
      createUnavailableError: (message) => new Error(message),
      describeTimeout: (ms) => `Document drafts worker timed out after ${ms}ms`,
      describeExit: (code) => `Document drafts worker exited with code ${code}`,
      describeCrashLoop: (lastError) => `Document drafts worker crashed repeatedly: ${lastError}`,
      onUnavailable: (error) =>
        console.warn('[collaboration] document drafts worker unavailable:', error)
    })
  }

  /** Runs in the order asked. Rejects if the change could not be saved. */
  async call<K extends DocumentDraftsOperation>(
    operation: K,
    ...args: DocumentDraftsArgs<K>
  ): Promise<DocumentDraftsValue<K>> {
    if (this.queue.isRetiring) {
      await this.queue.retired().catch(() => undefined)
    }
    const path = this.databasePath()
    const response = await this.queue.dispatch(
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: operation and args are the pair one K names, which a union of requests cannot express.
      (id) => ({ id, path, operation, args }) as DocumentDraftsRequest,
      OPERATION_TIMEOUT_MS
    )
    if (!response.ok) {
      throw new Error(response.error)
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the worker answers with this operation's own return value unchanged.
    return response.value as DocumentDraftsValue<K>
  }
}
