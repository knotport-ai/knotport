import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import type {
  CollaborationInput,
  CollaborationOutput
} from '../../../../../shared/conversations/collaboration-wire'
import type { ChatDocumentAttachment } from '../../../../../shared/conversations/chat-document-attachments'
import { requireCollaboration } from '@/lib/collaboration/require-collaboration'
import { readFileAsBase64, type DroppedChatFile } from './chat-file-intake'

const MAX_DOCUMENT_BYTES = 25 * 1024 * 1024

type Selection = NonNullable<CollaborationOutput<'files.select'>>

export type StagedChatDocument = {
  selection: Selection
  startId: string
  commitId: string
  uploadId?: string
  result?: ChatDocumentAttachment
}

export type StageDocumentInput =
  | { kind: 'path'; filePath: string }
  | { kind: 'entry'; entry: DroppedChatFile }

export function stageChatDocument(selection: Selection): StagedChatDocument {
  return {
    selection,
    startId: createNonSecureContextUuid(),
    commitId: createNonSecureContextUuid()
  }
}

export async function stageChatDocumentBatch(
  items: readonly StageDocumentInput[],
  isCurrent: () => boolean
): Promise<{
  addedDocs: StagedChatDocument[]
  skippedDirectories: number
  skippedTooLarge: boolean
  failed: boolean
}> {
  const api = window.api?.collaboration
  let skippedDirectories = 0
  let skippedTooLarge = false
  let failed = false
  const addedDocs: StagedChatDocument[] = []
  if (!api) {
    return { addedDocs, skippedDirectories, skippedTooLarge, failed: true }
  }
  for (const item of items) {
    if (!isCurrent()) {
      break
    }
    try {
      let result
      if (item.kind === 'path') {
        if (!api.files.stagePath) {
          failed = true
          continue
        }
        result = await api.files.stagePath({ filePath: item.filePath })
      } else if (item.entry.path && api.files.stagePath) {
        result = await api.files.stagePath({ filePath: item.entry.path })
      } else if (api.files.stageBytes) {
        if (item.entry.file.size > MAX_DOCUMENT_BYTES) {
          skippedTooLarge = true
          continue
        }
        const dataBase64 = await readFileAsBase64(item.entry.file)
        result = await api.files.stageBytes({ name: item.entry.file.name, dataBase64 })
      } else {
        failed = true
        continue
      }
      if (result.ok) {
        addedDocs.push(stageChatDocument(result.value))
      } else if (result.error.code === 'IS_DIRECTORY') {
        skippedDirectories += 1
      } else if (result.error.code === 'TOO_LARGE') {
        skippedTooLarge = true
      } else {
        failed = true
      }
    } catch {
      failed = true
    }
  }
  return { addedDocs, skippedDirectories, skippedTooLarge, failed }
}

/** An empty file has no size to show, and readers take only a positive one. */
function knownSize(sizeBytes: number | undefined): { sizeBytes?: number } {
  return sizeBytes ? { sizeBytes } : {}
}

/** The same file already on the chat's shelf, so attaching it pins that version, not a copy. */
export async function findSharedChatDocument(
  spaceId: string,
  { selection }: StagedChatDocument
): Promise<ChatDocumentAttachment | undefined> {
  const listed = await window.api?.collaboration?.files.list?.({ spaceId }).catch(() => null)
  const shared = listed?.ok
    ? listed.value.items.find(
        (file) => file.name === selection.name && file.latestRevision.sha256 === selection.sha256
      )
    : undefined
  return (
    shared && {
      kind: 'document',
      fileId: shared.fileId,
      revisionId: shared.latestRevision.revisionId,
      name: shared.name,
      ...knownSize(shared.latestRevision.sizeBytes)
    }
  )
}

export async function publishChatDocument(
  spaceId: string,
  document: StagedChatDocument
): Promise<ChatDocumentAttachment> {
  document.result ??= await findSharedChatDocument(spaceId, document)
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
    name: file.name,
    ...knownSize(selection.sizeBytes)
  }
  return document.result
}
