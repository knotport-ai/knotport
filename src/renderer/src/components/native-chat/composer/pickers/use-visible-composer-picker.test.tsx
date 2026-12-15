// @vitest-environment happy-dom
import { act, renderHook, cleanup } from '@testing-library/react'
import { afterEach, it, expect } from 'vitest'
import { NativeChatRoomContext } from '../../native-chat-room-context'
import { useVisibleComposerPicker } from './use-visible-composer-picker'
import { matchMentionTrigger } from '../../../../../../shared/native-chat/input/composer/native-chat-composer-autocomplete'
import { botMentionToken } from '../../../../../../shared/bots/bot-mention-context'
import { agentReferenceToken } from '../../../../../../shared/orchestration/mailbox/orchestration-agent-reference'
import { nativeChatRoomNameMatches } from '../../../../../../shared/native-chat/input/native-chat-room-mentions'
import { extractMentionQuery } from '../../../bots/unified-group-mentions'

const room = { mentions: [], unavailable: [], replies: null, withFiles: false }

afterEach(cleanup)
it('keeps a completed chat recipient closed even when text could match a longer name', () => {
  const bot = botMentionToken({ name: 'Milo', id: 'demo' })
  expect(matchMentionTrigger(`${bot} hi`, () => true)).toBeNull()
  expect(matchMentionTrigger(`${bot} hi @Mi`, () => true)?.query).toBe('Mi')
  const token = agentReferenceToken({ label: 'Milo', address: 'term_demo', hostKey: 'local' })
  expect(matchMentionTrigger(`${token} hi`, () => true)).toBeNull()
  expect(matchMentionTrigger(`${token} hi @Lu`, () => true)?.query).toBe('Lu')
  const names = (query: string) =>
    nativeChatRoomNameMatches([{ name: 'Milo' }, { name: 'Release Manager' }], query)
  expect(matchMentionTrigger('@Milo hi', names)).toBeNull()
  expect(matchMentionTrigger('@Release M', names)?.query).toBe('Release M')
})
it('hides the bot menu during composition and on no matches, preserving candidate and error rows', () => {
  const picker = { mode: 'mention', query: 'Lu', triggerKey: '@0' } as const
  const { result, rerender } = renderHook(
    ({ files, failed }: { files: string[]; failed: boolean }) =>
      useVisibleComposerPicker(picker, { files, loading: false, failed }),
    {
      initialProps: { files: ['Luna'], failed: false },
      wrapper: ({ children }) => (
        <NativeChatRoomContext.Provider value={room}>{children}</NativeChatRoomContext.Provider>
      )
    }
  )
  expect(result.current.autocomplete).toBe(picker)
  act(() => result.current.setComposing(true))
  expect(result.current.autocomplete.mode).toBe('none')
  act(() => result.current.setComposing(false))
  expect(result.current.autocomplete).toBe(picker)
  rerender({ files: [], failed: true })
  expect(result.current.autocomplete).toBe(picker)
  rerender({ files: [], failed: false })
  expect(result.current.autocomplete.mode).toBe('none')
})
it('ignores the picked @ even inside the chip, accepts a new @ and closes away from it', () => {
  const picked = [{ start: 2, end: 10, token: '@A B Bot', mention: {} }]
  const text = 'x @A B Bot hi @'
  expect(extractMentionQuery(text, 5, picked)).toBeNull()
  expect(extractMentionQuery(text, 13, picked)).toBeNull()
  expect(extractMentionQuery(text, text.length, picked)?.query).toBe('')
  expect(extractMentionQuery(text, 1, picked)).toBeNull()
  expect(extractMentionQuery('@A B', 4)?.query).toBe('A B')
})
