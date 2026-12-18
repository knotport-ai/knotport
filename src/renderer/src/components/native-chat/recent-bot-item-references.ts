import { extractBotItemReferenceNumbers } from '../../../../shared/bots/bot-item-references'
import {
  isTextBlock,
  type NativeChatMessage
} from '../../../../shared/native-chat/native-chat-types'

export function recentBotItemReferences(messages: readonly NativeChatMessage[]) {
  const found = new Set<number>()
  for (let index = Math.max(0, messages.length - 40); index < messages.length; index++) {
    const message = messages[index]
    if (!message || message.role !== 'assistant') {
      continue
    }
    for (const block of message.blocks) {
      if (isTextBlock(block)) {
        for (const number of extractBotItemReferenceNumbers(block.text)) {
          found.add(number)
        }
      }
    }
  }
  return [...found]
}
