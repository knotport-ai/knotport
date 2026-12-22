import * as z from 'zod'
import { Account as AccountIdSchema } from './collaboration-wire-models'
import {
  binary,
  DOCUMENT_PUSH_UPDATES,
  DOCUMENT_SNAPSHOT_BYTES,
  DOCUMENT_UPDATE_BYTES,
  documentSummarySchema,
  documentTarget,
  pendingUpdate,
  sequence,
  uuid,
  type CollaborationDocument
} from './collaboration-document-wire'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

const accountTarget = lazyZodSchema(() => documentTarget.extend({ accountId: AccountIdSchema }))
const accountSpace = lazyZodSchema(() => accountTarget.pick({ accountId: true, spaceId: true }))
const localCheckpoint = lazyZodSchema(() =>
  z.object({
    document: documentSummarySchema,
    update: binary(DOCUMENT_SNAPSHOT_BYTES),
    sequence
  })
)
const localUpdate = lazyZodSchema(() =>
  pendingUpdate.extend({
    text: z.string().max(DOCUMENT_UPDATE_BYTES),
    batchId: uuid.nullable()
  })
)

export const collaborationDocumentLocalOperations = {
  listCached: accountSpace,
  load: accountTarget,
  enqueue: lazyZodSchema(() =>
    accountTarget.extend({ update: localUpdate.omit({ batchId: true }) })
  ),
  prepare: accountTarget,
  checkpoint: lazyZodSchema(() =>
    accountTarget.extend({
      checkpoint: localCheckpoint,
      acknowledged: z.array(uuid).max(DOCUMENT_PUSH_UPDATES)
    })
  ),
  removeCheckpoint: accountTarget,
  discard: accountTarget
} as const

export const COLLABORATION_DOCUMENT_DRAFT_CHANNEL = 'collaboration:documentDraft'
export const COLLABORATION_DOCUMENT_SUGGEST_CHANNEL = 'collaboration:documentSuggest'
export const COLLABORATION_DOCUMENT_SUGGEST_CANCEL_CHANNEL = 'collaboration:documentSuggestCancel'
export const DOCUMENT_SUGGESTION_EXCERPT_MAX = 8000
export const DOCUMENT_SUGGESTION_UNAVAILABLE = 'DOCUMENT_SUGGESTION_UNAVAILABLE'
export const DOCUMENT_SUGGESTION_NO_AGENT = 'DOCUMENT_SUGGESTION_NO_AGENT'
/** The document a suggestion was asked for; one request runs per document at a time. */
export const collaborationDocumentSuggestionTarget = accountTarget
export type CollaborationDocumentSuggestionTarget = z.input<typeof accountTarget>
export const collaborationDocumentSuggestionInput = lazyZodSchema(() =>
  accountTarget.extend({
    excerpt: z.string().min(1).max(DOCUMENT_SUGGESTION_EXCERPT_MAX),
    instruction: z.string().trim().min(1).max(500),
    /** One of the viewer's own bots; absent or null uses the default agent. */
    botId: z.string().min(1).max(128).nullable().optional()
  })
)
export type CollaborationDocumentSuggestionInput = z.input<
  typeof collaborationDocumentSuggestionInput
>

export type CollaborationDocumentLocalOperation = keyof typeof collaborationDocumentLocalOperations
export type CollaborationDocumentLocalInput<K extends CollaborationDocumentLocalOperation> =
  z.input<(typeof collaborationDocumentLocalOperations)[K]>
export type CollaborationDocumentLocalUpdate = z.output<typeof localUpdate>
export type CollaborationDocumentCheckpoint = z.output<typeof localCheckpoint>
export type CollaborationDocumentLocalState = {
  checkpoint: CollaborationDocumentCheckpoint | null
  updates: CollaborationDocumentLocalUpdate[]
  blocked: boolean
}
type CollaborationDocumentLocalOutputs = {
  listCached: CollaborationDocument[]
  load: CollaborationDocumentLocalState
  enqueue: void
  prepare: CollaborationDocumentLocalUpdate[]
  checkpoint: void
  removeCheckpoint: void
  discard: void
}
export type CollaborationDocumentLocalOutput<K extends CollaborationDocumentLocalOperation> =
  CollaborationDocumentLocalOutputs[K]
export type CollaborationDocumentLocalApi = {
  [K in CollaborationDocumentLocalOperation]: (
    input: CollaborationDocumentLocalInput<K>
  ) => Promise<CollaborationDocumentLocalOutput<K>>
}
