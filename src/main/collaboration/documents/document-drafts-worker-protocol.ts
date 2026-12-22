// Electron-free protocol between `DocumentDraftsClient` and `document-drafts-worker-entry`.
import type { DocumentDrafts } from './document-drafts'

export type DocumentDraftsOperation =
  | 'load'
  | 'listCached'
  | 'enqueue'
  | 'prepare'
  | 'checkpoint'
  | 'removeCheckpoint'
  | 'discard'
  | 'suspendCheckpoints'
  | 'confirmAccess'
  | 'clearAccount'

export type DocumentDraftsArgs<K extends DocumentDraftsOperation> = Parameters<DocumentDrafts[K]>
export type DocumentDraftsValue<K extends DocumentDraftsOperation> = ReturnType<DocumentDrafts[K]>

export type DocumentDraftsRequest = {
  [K in DocumentDraftsOperation]: {
    id: number
    path: string
    operation: K
    args: DocumentDraftsArgs<K>
  }
}[DocumentDraftsOperation]

export type DocumentDraftsResponse =
  | { id: number; ok: true; value: unknown }
  | { id: number; ok: false; error: string }
