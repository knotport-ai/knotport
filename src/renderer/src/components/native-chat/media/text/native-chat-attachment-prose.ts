import {
  chatTextAttachmentName,
  nativeChatTextAttachmentParts
} from '../../../../../../shared/native-chat/attachments/native-chat-text-attachment-references'

/**
 * The words of a message whose files are drawn under them. A path that ends a line, or fills one, only attaches its
 * file, so it goes; a path inside a sentence stays as the file's name, so the sentence still reads.
 */
export function nativeChatProseWithoutAttachments(text: string, paths: readonly string[]): string {
  if (paths.length === 0) {
    return text
  }
  const drawn = new Set(paths)
  const parts = nativeChatTextAttachmentParts(text, true, (path) => drawn.has(path))
  let words = ''
  for (let index = parts.length - 1; index >= 0; index -= 1) {
    const part = parts[index]!
    if (part.path === undefined) {
      words = part.text + words
    } else if (/^[ \t]*(?:\r?\n|$)/.test(words)) {
      words = words.replace(/^[ \t]+/, '')
    } else {
      words = chatTextAttachmentName(part.path) + words
    }
  }
  return words
    .replace(/[ \t]+$/gm, (spaces) => (spaces.length === 2 ? spaces : ''))
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
