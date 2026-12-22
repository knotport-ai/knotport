import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import type * as Y from 'yjs'
import {
  DOCUMENT_UPDATE_BYTES,
  type CollaborationDocument,
  type CollaborationDocumentTarget
} from '../../../../../shared/conversations/collaboration-document-wire'
import type {
  CollaborationDocumentLocalInput,
  CollaborationDocumentLocalState
} from '../../../../../shared/conversations/collaboration-document-local-wire'
import { DocumentReplicaText } from './document-replica-text'
import {
  DocumentSyncError,
  documentSyncFailure,
  pullDocumentChanges,
  submitDocumentChanges,
  unwrap,
  type DocumentsApi
} from './document-sync-transport'
import {
  blockedDocumentView,
  initialDocumentView,
  type DocumentReplicaView
} from './document-sync-state'
import { encodeDocumentBytes } from './document-yjs'

/** An isolated edit leaves almost at once; continuous typing sends at most this often, so two
 *  people writing together stay well inside the service's per-account call budget. */
const LOCAL_EDIT_DELAY_MS = 120
const LOCAL_EDIT_GAP_MS = 650
const REMOTE_NOTICE_DELAY_MS = 60
const IDLE_RECHECK_MS = 15_000
const MAX_BACKOFF_MS = 10_000

export class DocumentReplica {
  private readonly text = new DocumentReplicaText((update, insertions) =>
    this.onLocalEdit(update, insertions)
  )
  private readonly listeners = new Set<() => void>()
  private readonly draftTarget: CollaborationDocumentLocalInput<'load'>
  private view = initialDocumentView()
  private local: CollaborationDocumentLocalState | null = null
  private epoch = 0
  private initialized = false
  private disposed = false
  private running = false
  private rerun = false
  private timer: ReturnType<typeof setTimeout> | undefined
  private timerAt = 0
  private lastPushAt = 0
  private checkedAt = 0
  /** Permissions may have changed, so the next pass reads the doc's own record first. */
  private accessStale = true
  /** Someone else may have written, so the next pass pulls before it pushes. */
  private remoteStale = true
  private pendingWrites = Promise.resolve()
  private subscribeDispose: (() => void) | undefined
  private backoff = 1_000

  constructor(
    private readonly api: DocumentsApi,
    readonly target: CollaborationDocumentTarget,
    readonly accountId: string
  ) {
    this.draftTarget = { ...target, accountId }
  }

  get markdown(): Y.Text {
    return this.text.markdown
  }

  get undo(): Y.UndoManager {
    return this.text.undo
  }

  private onLocalEdit(update: Uint8Array, text: string): void {
    if (update.byteLength > DOCUMENT_UPDATE_BYTES) {
      this.set({ phase: 'error', code: 'LOCAL_UPDATE_TOO_LARGE', recoveryText: text })
      return
    }
    this.set({ queued: this.view.queued + 1 })
    const write = this.api.drafts.enqueue({
      ...this.draftTarget,
      update: { updateId: createNonSecureContextUuid(), update: encodeDocumentBytes(update), text }
    })
    this.pendingWrites = Promise.all([this.pendingWrites, write]).then(() => undefined)
    void this.pendingWrites.catch(() =>
      this.set({ phase: 'error', code: 'LOCAL_SAVE_FAILED', recoveryText: text })
    )
    if (this.view.phase === 'offline') {
      return
    }
    const sinceLastPush = Date.now() - this.lastPushAt
    this.schedule(Math.max(LOCAL_EDIT_DELAY_MS, LOCAL_EDIT_GAP_MS - sinceLastPush))
  }

  getSnapshot = (): DocumentReplicaView => this.view

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private set(delta: Partial<DocumentReplicaView>): void {
    if (this.disposed) {
      return
    }
    this.view = { ...this.view, ...delta }
    for (const listener of this.listeners) {
      listener()
    }
  }

  start(): void {
    this.subscribeDispose = this.api.subscribe(({ accountId, generation, collections }) => {
      if (accountId !== this.draftTarget.accountId || generation <= this.epoch) {
        return
      }
      this.epoch = generation
      this.remoteStale = true
      // Text pushes and comments announce `documents` alone; every access change adds one of these.
      this.accessStale ||= collections.some((name) => name === 'activity' || name === 'spaces')
      this.schedule(REMOTE_NOTICE_DELAY_MS)
    })
    window.addEventListener('online', this.wake)
    window.addEventListener('offline', this.wake)
    this.wake()
  }

  /** Checks access, then pulls and pushes. */
  wake = (): void => {
    this.accessStale = true
    this.remoteStale = true
    this.schedule(0)
  }

  /** Never postpones a pass that is already due sooner. */
  private schedule(delay: number): void {
    const at = Date.now() + delay
    if (this.disposed || (this.timer !== undefined && this.timerAt <= at)) {
      return
    }
    clearTimeout(this.timer)
    this.timerAt = at
    this.timer = setTimeout(() => {
      this.timer = undefined
      void this.sync()
    }, delay)
  }

  private async pull(): Promise<void> {
    this.remoteStale = false
    this.text.cursor = await pullDocumentChanges(
      this.api,
      this.draftTarget,
      this.text.cursor,
      (update) => this.text.applyRemote(update),
      () => !this.disposed
    )
  }

  private recover(
    local: CollaborationDocumentLocalState,
    document: CollaborationDocument | null
  ): void {
    if (this.view.phase !== 'blocked' || this.view.document?.documentId !== document?.documentId) {
      if (document) {
        this.text.revertToConfirmed()
      } else {
        this.text.clear()
        this.initialized = false
      }
    }
    this.set(blockedDocumentView(document, local.updates, this.text.cursor))
  }

  private async checkpoint(document: CollaborationDocument, acknowledged: string[]): Promise<void> {
    await this.api.drafts.checkpoint({
      ...this.draftTarget,
      checkpoint: {
        document,
        sequence: this.text.cursor,
        update: this.text.encodeConfirmed()
      },
      acknowledged
    })
  }

  private async sync(): Promise<void> {
    if (this.running) {
      this.rerun = true
      return
    }
    this.running = true
    let nextDelay: number | null = IDLE_RECHECK_MS
    if (Date.now() - this.checkedAt >= IDLE_RECHECK_MS) {
      this.accessStale = true
      this.remoteStale = true
    }
    const known = this.view.phase === 'up-to-date' && !this.accessStale ? this.view.document : null
    try {
      await this.pendingWrites
      this.local ??= await this.api.drafts.load(this.draftTarget)
      if (this.disposed) {
        return
      }
      if (!this.initialized && this.local.checkpoint) {
        this.text.applyRemote(this.local.checkpoint.update)
        this.text.cursor = this.local.checkpoint.sequence
      }
      const previousCursor = this.text.cursor
      const previousVersion = this.view.document?.version
      this.accessStale = false
      this.checkedAt = known ? this.checkedAt : Date.now()
      const document = known ?? unwrap(await this.api.get(this.target, this.accountId))
      if (!known || this.remoteStale || !this.initialized) {
        await this.pull()
      }
      if (this.disposed) {
        return
      }
      if (
        this.local.blocked ||
        (!document.permissions.write && this.view.queued + this.local.updates.length > 0)
      ) {
        await this.api.drafts.removeCheckpoint(this.draftTarget)
        this.local = await this.api.drafts.load(this.draftTarget)
        this.recover(this.local, document)
        return
      }
      if (!this.initialized) {
        this.text.applyPending(this.local.updates)
        this.initialized = true
        this.set({ queued: this.local.updates.length })
      }
      const pushed = document.permissions.write
        ? await submitDocumentChanges(this.api, this.draftTarget)
        : null
      if (pushed) {
        this.lastPushAt = Date.now()
        if (this.remoteStale || !this.text.confirmOwn(pushed)) {
          await this.pull()
        }
        if (this.disposed) {
          return
        }
        if (BigInt(this.text.cursor) < BigInt(pushed.latestSequence)) {
          throw new DocumentSyncError('INVALID_RESPONSE', 502)
        }
        await this.checkpoint(
          document,
          pushed.accepted.map((update) => update.updateId)
        )
        this.local = await this.api.drafts.load(this.draftTarget)
        this.set({ queued: this.local.updates.length })
        if (this.local.updates.length > 0) {
          nextDelay = LOCAL_EDIT_DELAY_MS
        }
      } else if (
        previousCursor !== this.text.cursor ||
        previousVersion !== document.version ||
        !this.local.checkpoint
      ) {
        await this.checkpoint(document, [])
        this.local = await this.api.drafts.load(this.draftTarget)
      }
      this.backoff = 1_000
      this.set({ document, phase: 'up-to-date', latestSequence: this.text.cursor, code: null })
    } catch (error) {
      if (this.disposed) {
        return
      }
      this.accessStale = true
      this.remoteStale = true
      const { code, kind } = documentSyncFailure(error)
      if (known && kind === 'refused') {
        // Refused on remembered permissions: read the current ones before deciding what to keep.
        nextDelay = 0
        return
      }
      if (kind === 'refused' || kind === 'missing') {
        // Only an access notice or a reconnect can bring the doc back, so stop asking.
        nextDelay = null
        try {
          await this.api.drafts.removeCheckpoint(this.draftTarget)
          this.local = await this.api.drafts.load(this.draftTarget)
          this.recover(this.local, null)
        } catch {
          this.set({ document: null, phase: 'error', code: 'LOCAL_SAVE_FAILED' })
        }
        return
      }
      if (!this.initialized && this.local?.checkpoint && !this.local.blocked) {
        this.text.applyPending(this.local.updates)
        this.initialized = true
        this.set({ document: this.local.checkpoint.document, queued: this.local.updates.length })
      }
      // Being asked to slow down keeps the doc editable; the queue is already saved on this device.
      if (kind !== 'throttled' || this.view.phase !== 'up-to-date') {
        this.set({
          phase: kind === 'offline' ? 'offline' : 'error',
          code,
          latestSequence: this.text.cursor
        })
      }
      nextDelay = this.backoff
      this.backoff = Math.min(this.backoff * 2, MAX_BACKOFF_MS)
    } finally {
      this.running = false
      const delay = this.rerun ? 0 : nextDelay
      this.rerun = false
      if (delay !== null) {
        this.schedule(delay)
      }
    }
  }

  dispose(): void {
    this.disposed = true
    clearTimeout(this.timer)
    window.removeEventListener('online', this.wake)
    window.removeEventListener('offline', this.wake)
    this.subscribeDispose?.()
    this.text.destroy()
  }
}
