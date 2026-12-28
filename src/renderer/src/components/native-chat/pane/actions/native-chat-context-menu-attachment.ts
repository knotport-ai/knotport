import {
  readNativeChatCopyImage,
  type NativeChatCopyImage
} from '../../media/images/native-chat-image-copy'
import {
  readChatCopyFile,
  type ChatCopyFile
} from '@/lib/clipboard/attachments/chat-attachment-copy'
import type { NativeChatContextMenuTarget } from './native-chat-context-menu-target'

export type CopyableAttachment = { image?: NativeChatCopyImage; file?: ChatCopyFile }

/** What was pressed, or what a message without words carries when the press landed beside it. */
export function readCopyableAttachment(
  pressed: EventTarget,
  target: NativeChatContextMenuTarget
): CopyableAttachment {
  const image = readNativeChatCopyImage(pressed)
  const file = image ? undefined : readChatCopyFile(pressed)
  const row =
    image || file || target.messageText || !(pressed instanceof Element)
      ? null
      : pressed.closest('[data-native-chat-message-author]')
  if (!row) {
    return { image, file }
  }
  const rowImage = readNativeChatCopyImage(row, { within: true })
  return { image: rowImage, file: rowImage ? undefined : readChatCopyFile(row, { within: true }) }
}
