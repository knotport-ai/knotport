// Model-assisted Find-in-chat for virtualized conversation transcripts with exact whole-model counts.
import { createContext } from 'react'
import { chatDocumentAttachments } from '../../../../../shared/conversations/chat-document-attachments'
import type { MessageView } from '../../../../../shared/conversations/chat-view'
import { nativeChatFindQuery } from '../../../components/native-chat/viewport/find/native-chat-find-query'

export type ConversationModelFindMatch = {
  messageId: string
  occurrence: number
}

export type ConversationModelFindContextValue = {
  messages: readonly MessageView[]
  /** Pin and scroll a message into view so DOM highlight ranges can bind to it. */
  revealMessage: (messageId: string, options?: { align?: 'start' | 'center' | 'end' }) => void
  /** Track the active match messageId so the virtualizer pins it and maintains hysteresis. */
  onActiveMatchMessageChange?: (messageId: string | null) => void
}

export const ConversationModelFindContext = createContext<ConversationModelFindContextValue | null>(
  null
)

function searchableMessageText(message: MessageView): string {
  const parts: string[] = []
  if (message.body) {
    parts.push(message.body)
  }
  const docs = chatDocumentAttachments(message.metadata)
  for (const doc of docs) {
    if (doc.name) {
      parts.push(doc.name)
    }
  }
  return parts.join('\n')
}

/** Exact case-insensitive match list across all loaded messages using `nativeChatFindQuery` normalization. */
export function findConversationModelMatches(
  messages: readonly MessageView[],
  rawQuery: string
): ConversationModelFindMatch[] {
  const normalized = nativeChatFindQuery(rawQuery)
  if (!normalized) {
    return []
  }
  const needle = normalized.toLowerCase()
  const matches: ConversationModelFindMatch[] = []
  for (const message of messages) {
    const haystack = searchableMessageText(message).toLowerCase()
    if (!haystack || haystack.length < needle.length) {
      continue
    }
    let pos = 0
    let occurrence = 0
    while (pos <= haystack.length - needle.length) {
      const found = haystack.indexOf(needle, pos)
      if (found === -1) {
        break
      }
      matches.push({ messageId: message.clientId, occurrence })
      occurrence += 1
      pos = found + needle.length
    }
  }
  return matches
}
