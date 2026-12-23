// A history message as a Bot reads it: its words, and what was attached by kind and count only. Names,
// contents, paths and voice transcripts stay out.
import {
  chatAttachmentPreviews,
  type ChatAttachmentPreview
} from '../../../shared/conversations/chat-attachment-preview'
import type { MessageView } from '../../../shared/conversations/chat-view'

const ATTACHMENT_KINDS = [
  'voice',
  'image',
  'video',
  'file',
  'location'
] as const satisfies readonly ChatAttachmentPreview['kind'][]

function markerFor(kind: ChatAttachmentPreview['kind'], count: number): string {
  if (kind === 'voice') {
    return count === 1 ? '[voice message]' : `[${count} voice messages]`
  }
  return `[${count} ${kind}${count === 1 ? '' : 's'}]`
}

export function historyMessageText(message: Pick<MessageView, 'body' | 'metadata'>): string {
  const attachments = chatAttachmentPreviews(message.metadata)
  const markers = ATTACHMENT_KINDS.flatMap((kind) => {
    const count = attachments.filter((attachment) => attachment.kind === kind).length
    return count > 0 ? [markerFor(kind, count)] : []
  })
  return markers.length > 0
    ? [message.body.trim(), ...markers].filter(Boolean).join(' ')
    : message.body
}
