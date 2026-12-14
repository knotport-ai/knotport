import { expect, it } from 'vitest'
import type { BotChatTreeChat } from '../../../../../shared/bots/bot-chat-tree'
import { homeChatNextActions } from './home-chat-next-actions'

const home: BotChatTreeChat = {
  chatId: 'known-home',
  title: 'Home Chat',
  origin: 'home',
  live: 'idle',
  lastActiveAt: 0,
  unread: false,
  closed: false,
  running: [],
  runningTotal: 0,
  finished: [],
  finishedTotal: 0,
  failedTotal: 0
}
const former = (chatId: string, fields: Partial<BotChatTreeChat>): BotChatTreeChat => ({
  ...home,
  chatId,
  origin: 'side',
  closed: true,
  ...fields
})

it('ranks unique work from this viewer’s former Homes and excludes unrelated chats', () => {
  const prior = former('prior', {
    formerHomeAt: 2,
    title: 'Login refresh',
    preview: 'Check the release build',
    running: [{ key: 'worker-1', state: 'running', title: 'Verify login', startedAt: 1 }],
    finished: [{ key: 'worker-2', state: 'done', title: 'Check UI', startedAt: 0 }]
  })
  const older = former('older', {
    formerHomeAt: 1,
    finished: [
      { key: 'worker-3', state: 'done', title: 'Check UI', startedAt: 0 },
      { key: 'worker-4', state: 'done', title: 'Investigate notes', startedAt: 0 }
    ]
  })
  const unrelated = former('ordinary', { title: 'Unrelated', preview: 'Other work' })
  expect(homeChatNextActions([home, unrelated, older, prior], home.chatId)).toEqual([
    { kind: 'continue', title: 'Verify login' },
    { kind: 'review', title: 'Check UI' },
    { kind: 'review', title: 'Investigate notes' }
  ])
  expect(homeChatNextActions([home, unrelated], home.chatId)).toEqual([])
  expect(homeChatNextActions([home, older], home.chatId)).toHaveLength(2)
  expect(homeChatNextActions([home, prior], 'other-bot-home')).toEqual([])
})
