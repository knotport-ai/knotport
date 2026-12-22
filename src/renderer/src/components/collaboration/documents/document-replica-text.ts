import * as Y from 'yjs'
import {
  createDocumentUndo,
  decodeDocumentBytes,
  DOCUMENT_LOCAL_EDIT,
  DOCUMENT_MARKDOWN,
  DOCUMENT_REMOTE_EDIT,
  encodeDocumentBytes
} from './document-yjs'

export type PushedDocumentUpdates = {
  accepted: { updateId: string; sequence: string }[]
  latestSequence: string
  updates: { updateId: string; update: string }[]
}

/** The text the service has confirmed, and the working copy with this person's edits on top. */
export class DocumentReplicaText {
  /** The last sequence in the confirmed text. */
  cursor = '0'
  undo: Y.UndoManager
  private confirmed = new Y.Doc()
  private working = new Y.Doc()
  private currentInsertions = ''

  constructor(private readonly onLocalEdit: (update: Uint8Array, insertions: string) => void) {
    this.confirmed.getText(DOCUMENT_MARKDOWN)
    this.undo = this.observeWorking()
  }

  get markdown(): Y.Text {
    return this.working.getText(DOCUMENT_MARKDOWN)
  }

  private observeWorking(): Y.UndoManager {
    const undo = createDocumentUndo(this.working)
    this.markdown.observe((event, transaction) => {
      if (transaction.origin === DOCUMENT_LOCAL_EDIT || transaction.origin === undo) {
        this.currentInsertions = event.delta
          .flatMap((edit) => (typeof edit.insert === 'string' ? [edit.insert] : []))
          .join('')
      }
    })
    this.working.on('update', (update: Uint8Array, origin: unknown) => {
      if (origin === DOCUMENT_LOCAL_EDIT || origin === undo) {
        const insertions = this.currentInsertions
        this.currentInsertions = ''
        this.onLocalEdit(update, insertions)
      }
    })
    return undo
  }

  applyRemote(update: string): void {
    const bytes = decodeDocumentBytes(update)
    Y.applyUpdate(this.confirmed, bytes, DOCUMENT_REMOTE_EDIT)
    Y.applyUpdate(this.working, bytes, DOCUMENT_REMOTE_EDIT)
  }

  /** Puts edits saved on this device back on top of the confirmed text. */
  applyPending(updates: readonly { update: string }[]): void {
    for (const { update } of updates) {
      Y.applyUpdate(this.working, decodeDocumentBytes(update), DOCUMENT_REMOTE_EDIT)
    }
  }

  /** Own updates that landed right after the cursor need no pull: the working copy has them. */
  confirmOwn({ accepted, latestSequence, updates }: PushedDocumentUpdates): boolean {
    const start = BigInt(this.cursor)
    if (
      BigInt(latestSequence) !== start + BigInt(accepted.length) ||
      accepted.some(({ sequence }, index) => BigInt(sequence) !== start + BigInt(index + 1))
    ) {
      return false
    }
    const byId = new Map(updates.map((entry) => [entry.updateId, entry.update]))
    for (const { updateId } of accepted) {
      const update = byId.get(updateId)
      if (update !== undefined) {
        Y.applyUpdate(this.confirmed, decodeDocumentBytes(update), DOCUMENT_REMOTE_EDIT)
      }
    }
    this.cursor = latestSequence
    return true
  }

  encodeConfirmed(): string {
    return encodeDocumentBytes(Y.encodeStateAsUpdate(this.confirmed))
  }

  /** Drops edits the service will not take, showing the text everyone else has. */
  revertToConfirmed(): void {
    this.working.destroy()
    this.working = new Y.Doc()
    this.undo = this.observeWorking()
    Y.applyUpdate(this.working, Y.encodeStateAsUpdate(this.confirmed), DOCUMENT_REMOTE_EDIT)
  }

  /** Forgets the text entirely, for a doc this person may no longer read. */
  clear(): void {
    this.confirmed.destroy()
    this.confirmed = new Y.Doc()
    this.confirmed.getText(DOCUMENT_MARKDOWN)
    this.cursor = '0'
    this.revertToConfirmed()
  }

  destroy(): void {
    this.working.destroy()
    this.confirmed.destroy()
  }
}
