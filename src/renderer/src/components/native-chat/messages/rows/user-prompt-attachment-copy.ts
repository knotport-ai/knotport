import type { NativeChatBlock } from '../../../../../../shared/native-chat/native-chat-types'
import { isRemoteWebClientLocation } from '@/app-shell/platform/web-client-location'
import {
  copyChatAttachment,
  readChatCopyFile
} from '@/lib/clipboard/attachments/chat-attachment-copy'
import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'
import {
  copyNativeChatImage,
  readNativeChatCopyImage
} from '../../media/images/native-chat-image-copy'
import {
  nativeChatFileOnlyPaths,
  nativeChatLocalCopyFile
} from '../../media/text/native-chat-local-copy-file'

/** Read from the drawn row, where the images' sources are already resolved. */
async function copyRowAttachment(control: Element): Promise<boolean> {
  const row = control.closest('[data-native-chat-message-author="user"]')
  const image = readNativeChatCopyImage(row, { within: true })
  if (image) {
    return copyNativeChatImage(image, { quiet: true })
  }
  const file = readChatCopyFile(row, { within: true })
  return file ? (await copyChatAttachment(file)) !== null : false
}

/** What Copy does for a prompt that is only an image, a file or a voice message; undefined when its
 *  words are what to copy, or there is nothing this window can copy. */
export function userPromptAttachmentCopy({
  words,
  voice,
  structuredAttachments,
  prose,
  runtimeContext
}: {
  words: string
  voice: boolean
  structuredAttachments: boolean
  prose: readonly NativeChatBlock[]
  runtimeContext: RuntimeFileOperationArgs | null | undefined
}): ((control: Element) => Promise<boolean>) | undefined {
  if (isRemoteWebClientLocation()) {
    return undefined
  }
  const attachmentOnly = words
    ? structuredAttachments &&
      nativeChatFileOnlyPaths(words).some((path) => nativeChatLocalCopyFile(path, runtimeContext))
    : voice || prose.some((block) => block.type === 'image-ref')
  return attachmentOnly ? copyRowAttachment : undefined
}
