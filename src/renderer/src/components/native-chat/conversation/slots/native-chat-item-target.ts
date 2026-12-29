import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import { botItemNoteHasItem } from '../../../../../../shared/bots/bot-item-note'
import type { NativeChatBotAskedItem } from '../../../../../../shared/native-chat/transcript/bot-chat/native-chat-bot-chat-rows'

/** Whether a row shows the item a link names: its note tells of it, or it asks or answered a question
 *  of it. An item handed over from another bot goes by that bot's uid in its question and by its own
 *  in the note, and a link can name either. */
export function nativeChatRowShowsItem(
  message: Pick<NativeChatMessage, 'botItemNote' | 'answeredAsks'>,
  needsYou: readonly NativeChatBotAskedItem[] | undefined,
  uid: string
): boolean {
  return (
    botItemNoteHasItem(message.botItemNote, uid) ||
    needsYou?.some((item) => item.uid === uid) === true ||
    message.answeredAsks?.some((ask) => ask.uid === uid) === true
  )
}
