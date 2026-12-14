import type { BotChatTreeChat } from '../../../../../shared/bots/bot-chat-tree'
import { formatPlainTextPreview } from '../../../../../shared/text/markdown-preview'

export type HomeChatNextAction = {
  kind: 'continue' | 'review' | 'revisit'
  title: string
}

/** Only work from the current viewer's recorded former Homes is eligible. */
export function homeChatNextActions(
  chats: readonly BotChatTreeChat[],
  currentHomeId: string
): HomeChatNextAction[] {
  if (
    !chats.some((chat) => chat.chatId === currentHomeId && chat.origin === 'home' && !chat.closed)
  ) {
    return []
  }
  const past = chats
    .filter((chat) => chat.formerHomeAt !== undefined && chat.chatId !== currentHomeId)
    .sort((a, b) => (b.formerHomeAt ?? 0) - (a.formerHomeAt ?? 0))
  const seen = new Set<string>()
  const actions: HomeChatNextAction[] = []
  const include = (kind: HomeChatNextAction['kind'], value: string): void => {
    const title = formatPlainTextPreview(value, { maxLength: 80 })
    const key = title.toLowerCase()
    if (title && !seen.has(key) && actions.length < 3) {
      seen.add(key)
      actions.push({ kind, title })
    }
  }
  for (const chat of past) {
    for (const worker of chat.running) {
      include('continue', worker.title)
    }
  }
  for (const chat of past) {
    for (const worker of chat.finished) {
      include(worker.state === 'failed' ? 'continue' : 'review', worker.title)
    }
  }
  for (const chat of past) {
    if (chat.preview && chat.title !== 'Previous Home Chat') {
      include('revisit', chat.title)
    }
  }
  return actions
}
