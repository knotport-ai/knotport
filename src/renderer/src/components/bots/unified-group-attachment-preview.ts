// Sidebar subtitle for a group message that carries attachments but no caption, such as "Alice: Photo".
import type { Translate } from '@/i18n/use-translate'
import type { Bot } from '../../../../shared/bot-types'
import { chatAttachmentPreviews } from '../../../../shared/conversations/chat-attachment-preview'
import type {
  GroupConversationView,
  LastMessagePreview
} from '../../../../shared/conversations/chat-view'
import type { AccountId } from '../../../../shared/conversations/people'
import { attachmentPreviewText } from '../conversations/attachment-preview-text'

export function formatGroupAttachmentPreview(
  message: LastMessagePreview,
  {
    group,
    accountId,
    localBots,
    t
  }: {
    group: GroupConversationView
    accountId: AccountId | null
    localBots: readonly Bot[]
    t: Translate
  }
): string {
  const text = attachmentPreviewText(chatAttachmentPreviews(message.metadata), t)
  const isBot = message.senderKind === 'bot'
  if (!text || (!isBot && message.senderId === accountId)) {
    return text
  }
  const name = isBot
    ? group.botMembers.find((b) => b.botId === message.senderBotId)?.displayName?.trim() ||
      localBots.find((b) => b.id === message.senderBotId)?.name.trim() ||
      'Bot'
    : group.members.find((m) => m.accountId === message.senderId)?.displayName?.trim() ||
      t('bots.groups.someone', 'Someone')
  return t('conversations.attachmentPreview.fromSender', '{{sender}}: {{text}}', {
    sender: name,
    text
  })
}
