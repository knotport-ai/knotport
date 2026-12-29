import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'

/** Whether a person wrote this mail, though an agent or chat carried it here. A person's words are
 *  never one of the background updates a chat folds or takes back. */
export function isNativeChatPersonsMail(message: Pick<NativeChatMessage, 'from'>): boolean {
  return message.from?.senders.some((sender) => sender.person !== undefined) === true
}
