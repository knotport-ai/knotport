// What `/summarize` reads: the chat's own words with who said them. Events, cards, encrypted bodies,
// deleted and failed messages stay out.
import type { MessageView } from '../../../../../shared/conversations/chat-view'
import type { ConversationSummaryMessage } from '../../../../../shared/conversations/conversation-summary'
import type { AccountId } from '../../../../../shared/conversations/people'

export function peopleSlashSummaryMessages(
  messages: readonly MessageView[],
  names: {
    self: AccountId
    /** How the summary names you. */
    you: string
    person: (accountId: AccountId) => string | null
    bot: (botId: string) => string | null
  }
): ConversationSummaryMessage[] {
  return messages.flatMap((message) => {
    const kind = message.kind ?? 'text'
    if (
      (kind !== 'text' && kind !== 'bot_reply') ||
      message.senderKind === 'system' ||
      message.deletedAt ||
      message.bodyFormat === 'e2e-v1' ||
      message.state === 'failed' ||
      !message.body.trim()
    ) {
      return []
    }
    const author = message.senderBotId
      ? (names.bot(message.senderBotId) ?? 'Bot')
      : message.senderId === names.self
        ? names.you
        : (names.person(message.senderId) ?? 'Someone')
    return [{ author, text: message.body }]
  })
}
