// A check-back reaches the item's chat only while it is open in a tab; a chat closed, unreachable or
// running only in the background (no tab, nobody looking) sends it to Home Chat. Other item mail keeps
// reaching any chat that takes mail.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type * as BotsChats from '../runtime/rpc/methods/bots-chats'
import type * as Lineage from '../runtime/orchestration/addressing/session-lineage/structured-session-lineage'
import { botCheckBackMailSession, botMailSession } from './bot-mail-chat'
import { makeTestBot } from './bot.test-fixture'

const HOME = 'home-chat'
const tabs = {
  visible: new Set<string>(),
  background: new Set<string>(),
  taking: new Set<string>()
}

vi.mock('../runtime/rpc/methods/bots-chats', async (actual) => ({
  ...(await actual<typeof BotsChats>()),
  botChatTakingMail: async (_runtime: unknown, _bot: unknown, chatId: string) =>
    tabs.taking.has(chatId) ? { sessionId: chatId } : null,
  botChatTakingMailNow: (_runtime: unknown, _bot: unknown, chatId: string) =>
    chatId === HOME ? { sessionId: HOME } : null
}))

vi.mock(
  '../runtime/orchestration/addressing/session-lineage/structured-session-lineage',
  async (actual) => ({
    ...(await actual<typeof Lineage>()),
    readAgentSessionRecordStore: () => ({
      isSessionTabRetired: (id: string) => !tabs.visible.has(id),
      isSessionInBackground: (id: string) => tabs.background.has(id)
    })
  })
)

vi.mock('./bot-chat-session', () => ({
  runtimeBotChats: () => ({ ensure: async () => HOME })
}))

vi.mock('./bot-conversation-acts-for', () => ({
  botHomeOfChat: () => 'owner'
}))

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the routing reads nothing off the runtime itself here.
const runtime = {} as Parameters<typeof botMailSession>[0]
const bot = makeTestBot({ id: 'scout' })

beforeEach(() => {
  tabs.visible.clear()
  tabs.background.clear()
  tabs.taking.clear()
})

describe('check-back mail', () => {
  it('reaches the item chat while it is open in a tab', async () => {
    tabs.taking.add('side')
    tabs.visible.add('side')
    expect(await botCheckBackMailSession(runtime, bot, 'side')).toBe('side')
  })

  it('goes to Home Chat from a chat only running in the background', async () => {
    tabs.taking.add('worker-run')
    tabs.background.add('worker-run')
    expect(await botCheckBackMailSession(runtime, bot, 'worker-run')).toBe(HOME)
    // Other item mail still reaches the background chat that takes it.
    expect(await botMailSession(runtime, bot, 'worker-run')).toBe('worker-run')
  })

  it('goes to Home Chat from a chat closed or unreachable', async () => {
    expect(await botCheckBackMailSession(runtime, bot, 'closed')).toBe(HOME)
    tabs.taking.add('no-tab')
    expect(await botCheckBackMailSession(runtime, bot, 'no-tab')).toBe(HOME)
  })
})
