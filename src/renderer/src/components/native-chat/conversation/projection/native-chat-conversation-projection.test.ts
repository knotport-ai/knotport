import { expect, it } from 'vitest'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import { createNativeChatConversationProjection } from './native-chat-conversation-projection'

const answer = (id: string, blocks: NativeChatMessage['blocks']): NativeChatMessage => ({
  id,
  role: 'assistant',
  source: 'transcript',
  timestamp: 1,
  blocks
})
const read = {
  type: 'tool-call' as const,
  name: 'Read',
  input: { file_path: 'notes/plan.md' }
}
const text = (words: string) => ({ type: 'text' as const, text: words })

it('takes back a quiet marker and nothing that shares its row', () => {
  const project = createNativeChatConversationProjection()
  const alone = answer('alone', [text('NO_REPLY')])
  const afterStep = answer('after-step', [read, text('NO_REPLY')])
  const afterWords = answer('after-words', [text('Merged the notes.'), read, text('NO_REPLY')])
  const rows = [alone, afterStep, afterWords]
  const shown = project(rows, false)
  expect(shown.map(({ id }) => id)).toEqual(['after-step', 'after-words'])
  expect(shown[0]?.blocks).toEqual([read])
  expect(shown[1]?.blocks).toEqual(expect.arrayContaining([text('Merged the notes.'), read]))
  // The same rows project to the same objects, so nothing re-renders for them.
  expect(project([...rows], false)).toBe(shown)
})
