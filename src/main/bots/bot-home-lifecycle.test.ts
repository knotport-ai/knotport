import { describe, expect, it, vi } from 'vitest'
import { makeTestBot } from './bot.test-fixture'
import { botHomeLifecycle } from './bot-home-lifecycle'
import type { BotChatHost } from './bot-chat-session'

const HOME = 'owner-home'
const TEAMMATE_HOME = 'teammate-home'

function lifecycle(provider: string) {
  const deps = {
    bots: { setHome: vi.fn() },
    createChat: vi.fn(),
    closeChat: vi.fn(),
    dropUnreadMail: vi.fn(),
    switchHome: vi.fn(async () => {})
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: opening a Home reads only the record store's conversation lookup.
  const host = {
    deps: {
      store: {
        getConversation: (sessionId: string) =>
          sessionId === HOME || sessionId === TEAMMATE_HOME ? { sessionId, provider } : null
      }
    }
  } as unknown as BotChatHost
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the lifecycle uses only these dependencies.
  return { ...botHomeLifecycle(deps as never), deps, host }
}

const teammate = {
  kind: 'account',
  shareId: 'share-alice',
  accountId: 'acct-alice',
  name: 'Alice',
  email: 'alice@example.com',
  addedAt: 1,
  acceptedAt: 2,
  homeSessionId: TEAMMATE_HOME
} as const

describe('opening a Home after its agent changed', () => {
  it('opens the owner’s Home as it is, never replacing a Home switched in place', async () => {
    const { open, deps, host } = lifecycle('claude')
    const bot = makeTestBot({ id: 'bot-1', agent: 'codex', chatSessionId: HOME })

    expect(await open(host, bot, 'owner')).toBe(HOME)

    expect(deps.createChat).not.toHaveBeenCalled()
    expect(deps.closeChat).not.toHaveBeenCalled()
    expect(deps.bots.setHome).not.toHaveBeenCalled()
    expect(deps.switchHome).not.toHaveBeenCalled()
  })

  it('moves an owed Switch Home Chat into the same Home once, and keeps its id', async () => {
    const { open, deps, host } = lifecycle('claude')
    const bot = makeTestBot({
      id: 'bot-1',
      agent: 'codex',
      chatSessionId: HOME,
      homeSwitchOwed: true
    })

    expect(await open(host, bot, 'owner')).toBe(HOME)

    expect(deps.switchHome).toHaveBeenCalledExactlyOnceWith(host, bot, HOME)
    expect(deps.createChat).not.toHaveBeenCalled()
  })

  it('leaves a teammate’s Home on its own agent even while the owner’s Home owes a move', async () => {
    const { open, deps, host } = lifecycle('claude')
    const bot = makeTestBot({
      id: 'bot-1',
      agent: 'codex',
      chatSessionId: HOME,
      homeSwitchOwed: true,
      shares: [teammate]
    })

    expect(await open(host, bot, { accountId: 'acct-alice' })).toBe(TEAMMATE_HOME)

    expect(deps.switchHome).not.toHaveBeenCalled()
    expect(deps.createChat).not.toHaveBeenCalled()
  })

  it('settles an owed move before any Home exists without making one', async () => {
    const { settle, deps, host } = lifecycle('claude')
    const bot = makeTestBot({
      id: 'bot-1',
      agent: 'codex',
      chatSessionId: null,
      homeSwitchOwed: true
    })

    await settle(host, bot)

    expect(deps.switchHome).toHaveBeenCalledExactlyOnceWith(host, bot, null)
    expect(deps.createChat).not.toHaveBeenCalled()
  })
})
