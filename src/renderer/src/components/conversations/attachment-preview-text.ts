// Localized one-line label for a message that carries attachments but no caption.
import type { Translate } from '@/i18n/use-translate'
import {
  chatAttachmentPreviews,
  type ChatAttachmentPreview
} from '../../../../shared/conversations/chat-attachment-preview'

export function attachmentPreviewText(
  attachments: readonly ChatAttachmentPreview[],
  t: Translate
): string {
  const [first] = attachments
  if (!first) {
    return ''
  }
  const count = attachments.length
  const kind = attachments.every((item) => item.kind === first.kind) ? first.kind : 'mixed'
  switch (kind) {
    case 'image':
      return count === 1
        ? t('conversations.attachmentPreview.photo', 'Photo')
        : t('conversations.attachmentPreview.photoCount', '{{count}} Photos', { count })
    case 'video':
      return count === 1
        ? t('conversations.attachmentPreview.video', 'Video')
        : t('conversations.attachmentPreview.videoCount', '{{count}} Videos', { count })
    case 'voice':
      return count === 1
        ? t('voice.bubble.voiceMessage', 'Voice message')
        : t('conversations.attachmentPreview.voiceCount', '{{count}} Voice messages', { count })
    case 'location':
      return (
        (count === 1 && first.name) || t('conversations.attachmentPreview.location', 'Location')
      )
    case 'file':
      return count === 1
        ? first.name || t('conversations.attachmentPreview.file', 'File')
        : t('conversations.attachmentPreview.fileCount', '{{count}} Files', { count })
    case 'mixed':
      return t('conversations.attachmentPreview.attachmentCount', '{{count}} Attachments', {
        count
      })
  }
}

/** The attachment label when the body is blank; empty when a caption speaks for the message. */
export function captionlessAttachmentText(
  message: { body: string; metadata?: Record<string, unknown> },
  t: Translate
): string {
  return message.body.trim()
    ? ''
    : attachmentPreviewText(chatAttachmentPreviews(message.metadata), t)
}
