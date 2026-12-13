import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import type {
  CollaborationInput,
  CollaborationOutput
} from '../../../../../shared/conversations/collaboration-wire'
import type { ChatDocumentAttachment } from '../../../../../shared/conversations/chat-document-attachments'
import { requireCollaboration } from '@/lib/collaboration/require-collaboration'

type Selection = NonNullable<CollaborationOutput<'files.select'>>

export type StagedChatDocument = {
  selection: Selection
  startId: string
  commitId: string
  uploadId?: string
  result?: ChatDocumentAttachment
}

export function stageChatDocument(selection: Selection): StagedChatDocument {
  return {
    selection,
    startId: createNonSecureContextUuid(),
    commitId: createNonSecureContextUuid()
  }
}

export async function publishChatDocument(
  spaceId: string,
  document: StagedChatDocument
): Promise<ChatDocumentAttachment> {
  if (document.result) {
    return document.result
  }
  const api = window.api?.collaboration?.files
  if (!api) {
    throw new Error('COLLABORATION_UNAVAILABLE')
  }
  const { selection, startId, commitId } = document
  const start: CollaborationInput<'files.start'> = {
    spaceId,
    operationId: startId,
    name: selection.name,
    mediaType: 'application/octet-stream',
    sha256: selection.sha256,
    sizeBytes: selection.sizeBytes
  }
  document.uploadId ??= (await requireCollaboration(api.start(start))).uploadId
  const { uploadId } = document
  const uploaded = await requireCollaboration(
    api.upload({ spaceId, uploadId, selectionHandle: selection.selectionHandle })
  )
  if (!uploaded.uploaded) {
    throw new Error('COLLABORATION_UPLOAD_FAILED')
  }
  const file = await requireCollaboration(api.commit({ spaceId, uploadId, operationId: commitId }))
  document.result = {
    kind: 'document',
    fileId: file.fileId,
    revisionId: file.latestRevision.revisionId,
    name: file.name
  }
  return document.result
}
