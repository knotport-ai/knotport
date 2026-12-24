import { expect, it } from 'vitest'
import { nativeChatAttachmentPaths } from '../../../../../../shared/native-chat/attachments/native-chat-text-attachment-references'
import { nativeChatProseWithoutAttachments } from './native-chat-attachment-prose'

it.each([
  ['Please review\n@/tmp/a.md\n@/tmp/b.zip', 'Please review'],
  ['Please review @/tmp/a.md @"/tmp/my notes.md"', 'Please review'],
  ['First\n\n@/tmp/a.md\n\nThen ship it.', 'First\n\nThen ship it.'],
  ['Compare @/tmp/a.md with the old one.', 'Compare a.md with the old one.'],
  ['@/tmp/a.md', ''],
  ['Nothing attached  \nhere', 'Nothing attached  \nhere']
])('leaves the words of %j without the paths drawn as files', (text, words) => {
  expect(nativeChatProseWithoutAttachments(text, nativeChatAttachmentPaths(text))).toBe(words)
})
