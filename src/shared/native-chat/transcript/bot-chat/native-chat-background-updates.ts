// Which rows of a chat are background updates: what a chat folds together as they came, one after another.
import type { NativeChatMessage } from '../../native-chat-types'
import { mergedRunFailures } from '../events/native-chat-event-plan'
import { nativeChatBotChatRowKind } from './native-chat-bot-chat-rows'
import { tellsBotWorkerFailed, type BotStatusFacts } from './native-chat-bot-status-groups'
import { isNativeChatPersonsMail } from './native-chat-persons-mail'

/** Outside a bot's chat an agent's item bookkeeping draws too, as quiet lines that fold with the rest.
 *  The owner's own changes never do, nor does what a person sent through another agent. */
function isBackgroundUpdate(message: NativeChatMessage, botChat: boolean | undefined): boolean {
  if (isNativeChatPersonsMail(message)) {
    return false
  }
  const kind = nativeChatBotChatRowKind(message)
  return kind === 'update' || (!botChat && kind === 'hidden' && message.botItemNote?.by !== 'owner')
}

/** Whether the row folds with the updates around it. One that tells of a failure stays in sight on its
 *  own row and ends them. `facts` is read only for a row that could fold. */
export function nativeChatFoldsWithUpdates(
  message: NativeChatMessage,
  botChat: boolean | undefined,
  facts: () => BotStatusFacts
): boolean {
  return (
    isBackgroundUpdate(message, botChat) &&
    mergedRunFailures(message) === undefined &&
    !tellsBotWorkerFailed(message, facts())
  )
}
