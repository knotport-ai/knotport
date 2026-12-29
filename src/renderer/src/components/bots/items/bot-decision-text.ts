import { basename } from '@/lib/path'
import {
  isAbsoluteChatPath,
  nativeChatTextAttachmentParts
} from '../../../../../shared/native-chat/attachments/native-chat-text-attachment-references'

/** A decision's words as they draw: a path in them reads as its file's name. */
export function decisionText(text: string): string {
  return nativeChatTextAttachmentParts(text, true, isAbsoluteChatPath)
    .map((part) => (part.path ? basename(part.path) : part.text))
    .join('')
    .trim()
}
