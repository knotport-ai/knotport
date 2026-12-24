import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const MAX_CHAT_DOCUMENT_ATTACHMENTS = 8

const documentAttachmentSchema = lazyZodSchema(() =>
  z.object({
    kind: z.literal('document'),
    fileId: z.uuid(),
    revisionId: z.uuid(),
    name: z.string().min(1).max(255),
    // Older messages have none, and a bad one must not cost the reader the file.
    sizeBytes: z.number().int().positive().optional().catch(undefined)
  })
)

export type ChatDocumentAttachment = z.infer<typeof documentAttachmentSchema>

export function chatDocumentAttachments(
  metadata: Record<string, unknown> | undefined
): ChatDocumentAttachment[] {
  const raw = metadata?.attachments
  if (!Array.isArray(raw)) {
    return []
  }
  return raw
    .flatMap((entry) => documentAttachmentSchema.safeParse(entry).data ?? [])
    .slice(0, MAX_CHAT_DOCUMENT_ATTACHMENTS)
}

export function appendChatDocuments(
  metadata: Record<string, unknown> | undefined,
  documents: readonly ChatDocumentAttachment[]
): Record<string, unknown> | undefined {
  if (documents.length === 0) {
    return metadata
  }
  const attachments = Array.isArray(metadata?.attachments) ? metadata.attachments : []
  return { ...metadata, attachments: [...attachments, ...documents] }
}

export function delegationFileKey(attachment: ChatDocumentAttachment): string {
  return `${attachment.fileId}/${attachment.revisionId}`
}

export function delegationFileAttachment(id: string): ChatDocumentAttachment | null {
  const [fileId, revisionId, ...rest] = id.split('/')
  return rest.length === 0
    ? (documentAttachmentSchema.safeParse({ kind: 'document', fileId, revisionId, name: 'File' })
        .data ?? null)
    : null
}
