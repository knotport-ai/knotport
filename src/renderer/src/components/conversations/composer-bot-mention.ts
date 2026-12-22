// Lets a chat's transcript and its side panel start a message to a bot in that chat's own composer, or
// send one as the composer does.
import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { useLatestHandler } from '@/lib/use-latest-handler'
import type {
  BotId,
  ConversationId,
  MessageMentionView
} from '../../../../shared/conversations/chat-view'

export type ComposerBotMention = (bot: { botId: BotId; name: string }) => void
/** Sends a message to the chat itself, past the composer's own draft. */
export type ComposerPost = (text: string, mentions?: MessageMentionView[]) => void
type ChatComposer = { mentionBot: ComposerBotMention; post: ComposerPost }

/** The open composers of each chat, the last shown one last. */
const composers = new Map<ConversationId, readonly ChatComposer[]>()
const listeners = new Set<() => void>()

function setComposers(id: ConversationId, next: readonly ChatComposer[]): void {
  if (next.length > 0) {
    composers.set(id, next)
  } else {
    composers.delete(id)
  }
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** `mentionBot` is null where nothing can be written, such as a closed group. */
export function useProvideComposerBotMention(
  conversationId: ConversationId | null | undefined,
  mentionBot: ComposerBotMention | null,
  post: ComposerPost
): void {
  const mention = useLatestHandler<Parameters<ComposerBotMention>, void>((bot) => mentionBot?.(bot))
  const send = useLatestHandler(post)
  const writable = mentionBot !== null
  useEffect(() => {
    if (!conversationId || !writable) {
      return
    }
    const own: ChatComposer = {
      mentionBot: (bot) => mention(bot),
      post: (text, mentions) => send(text, mentions)
    }
    setComposers(conversationId, [...(composers.get(conversationId) ?? []), own])
    return () =>
      setComposers(
        conversationId,
        (composers.get(conversationId) ?? []).filter((composer) => composer !== own)
      )
  }, [conversationId, mention, send, writable])
}

function useChatComposer(conversationId: ConversationId): ChatComposer | null {
  const read = useCallback(() => composers.get(conversationId)?.at(-1) ?? null, [conversationId])
  return useSyncExternalStore(subscribe, read, read)
}

export function useComposerBotMention(conversationId: ConversationId): ComposerBotMention | null {
  return useChatComposer(conversationId)?.mentionBot ?? null
}

export function useComposerPost(conversationId: ConversationId): ComposerPost | null {
  return useChatComposer(conversationId)?.post ?? null
}
