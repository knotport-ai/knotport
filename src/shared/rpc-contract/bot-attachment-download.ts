import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const BOT_ATTACHMENT_DOWNLOAD_CAPABILITY = 'bots.attachment-download.v1'
export const CHAT_FILE_UPLOADS_CAPABILITY = 'agent-session.recorded-file-uploads.v1'
export const BOT_ATTACHMENT_READ_CHUNK = 'bots.attachments.owner.readChunk'

export type RecordedChatUpload = { uploadId: string; name: string }
export const RecordedChatUploadSchema = lazyZodSchema(() =>
  z.strictObject({
    uploadId: z.uuid(),
    name: z
      .string()
      .min(1)
      .max(255)
      .regex(/^[^/\\\p{C}]+$/u)
      .refine((name) => name !== '.' && name !== '..')
  })
)

export type MobileAttachment = { id: string; name: string; bytes: number }
export type PairedAttachmentGrantCheck = () => 'forbidden' | 'revoked' | undefined

// Opaque identifiers are never resolved as paths.
const id = () =>
  z
    .string()
    .min(1)
    .max(256)
    .regex(/^[^/\\\p{C}]+$/u)
    .refine((value) => value !== '.' && value !== '..')
export const BotAttachmentOwnerReadChunk = lazyZodSchema(() => {
  const chunk = { attachmentId: id(), offset: z.number().int().nonnegative() }
  return z.union([
    z.strictObject({ itemId: id(), commentId: id(), ...chunk }),
    z.strictObject({ conversationId: id(), messageId: id(), ...chunk })
  ])
})
