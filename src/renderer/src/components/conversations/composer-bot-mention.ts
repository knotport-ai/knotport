// Lets a chat's transcript and its side panel start a message to a bot in that chat's own composer.
import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { useLatestHandler } from '@/lib/use-latest-handler'
import type { BotId, ConversationId } from '../../../../shared/conversations/chat-view'

/** `words` follow the mention, before anything already written. */
export type ComposerBotMention = (bot: { botId: BotId; name: string; words?: string }) => void

/** The open composers of each chat, the last shown one last. */
const composers = new Map<ConversationId, readonly ComposerBotMention[]>()
const listeners = new Set<() => void>()

function setComposers(id: ConversationId, next: readonly ComposerBotMention[]): void {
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

/** Null where nothing can be written, such as a closed group. */
export function useProvideComposerBotMention(
  conversationId: ConversationId | null | undefined,
  mentionBot: ComposerBotMention | null
): void {
  const latest = useLatestHandler<Parameters<ComposerBotMention>, void>((bot) => mentionBot?.(bot))
  const writable = mentionBot !== null
  useEffect(() => {
    if (!conversationId || !writable) {
      return
    }
    const own: ComposerBotMention = (bot) => latest(bot)
    setComposers(conversationId, [...(composers.get(conversationId) ?? []), own])
    return () =>
      setComposers(
        conversationId,
        (composers.get(conversationId) ?? []).filter((mention) => mention !== own)
      )
  }, [conversationId, latest, writable])
}

export function useComposerBotMention(conversationId: ConversationId): ComposerBotMention | null {
  const read = useCallback(() => composers.get(conversationId)?.at(-1) ?? null, [conversationId])
  return useSyncExternalStore(subscribe, read, read)
}
