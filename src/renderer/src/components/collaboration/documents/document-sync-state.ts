import type { CollaborationDocument } from '../../../../../shared/conversations/collaboration-document-wire'

export type DocumentReplicaView = {
  document: CollaborationDocument | null
  phase: 'loading' | 'up-to-date' | 'offline' | 'blocked' | 'error'
  queued: number
  latestSequence: string
  recoveryText: string
  /** Why the doc is not up to date, for diagnosis; the phase is what people see. */
  code: string | null
}

export function initialDocumentView(): DocumentReplicaView {
  return {
    document: null,
    phase: 'loading',
    queued: 0,
    latestSequence: '0',
    recoveryText: '',
    code: null
  }
}

/** Edits the service refused stay on this device, readable, until the person copies or drops them. */
export function blockedDocumentView(
  document: CollaborationDocument | null,
  unsent: readonly { text: string }[],
  latestSequence: string
): DocumentReplicaView {
  return {
    document,
    phase: 'blocked',
    queued: unsent.length,
    latestSequence,
    recoveryText: unsent
      .map((update) => update.text)
      .filter(Boolean)
      .join('\n'),
    code: 'ACCESS_CHANGED'
  }
}
