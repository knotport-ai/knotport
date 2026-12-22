// Lets something in a transcript start a message to a bot in that chat's own composer.
import { createContext, useContext } from 'react'
import type { BotId } from '../../../../shared/conversations/chat-view'

export type ComposerBotMention = (bot: { botId: BotId; name: string }) => void

/** Null where nothing can be written, such as a closed group. */
const ComposerBotMentionContext = createContext<ComposerBotMention | null>(null)

export const ComposerBotMentionProvider = ComposerBotMentionContext.Provider

export function useComposerBotMention(): ComposerBotMention | null {
  return useContext(ComposerBotMentionContext)
}
