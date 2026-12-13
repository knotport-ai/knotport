import type { MessageView } from '../../../../shared/conversations/chat-view'
import { chatErrorSentence, getChatClientStore } from './chat-client-store'

/** Deletes a sent message for everyone: an error sentence, or null once the server removed it. */
export async function deleteChatMessageForEveryone(
  message: MessageView | undefined
): Promise<string | null> {
  const api = getChatClientStore().api
  if (!api || !message?.serverId) {
    return chatErrorSentence({ kind: api ? 'not-found' : 'off' })
  }
  try {
    const res = await api.deleteMessage({
      conversationId: message.conversationId,
      messageId: message.serverId
    })
    return res.ok ? null : chatErrorSentence(res.error)
  } catch {
    return chatErrorSentence({ kind: 'unreachable' })
  }
}
