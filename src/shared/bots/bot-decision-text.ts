import { getRuntimePathBasename } from '../file-access/cross-platform-path'
import {
  isAbsoluteChatPath,
  nativeChatTextAttachmentParts
} from '../native-chat/attachments/native-chat-text-attachment-references'

/** A decision's words as they draw: a path in them reads as its file's name. */
export function decisionText(text: string): string {
  return nativeChatTextAttachmentParts(text, true, isAbsoluteChatPath)
    .map((part) => (part.path ? getRuntimePathBasename(part.path) : part.text))
    .join('')
    .trim()
}

/** What an ask that was answered says of itself on its one line. */
export function answeredAskText({ question, title }: { question: string; title?: string }): string {
  return decisionText(question).replace(/\s+/g, ' ') || title || ''
}
