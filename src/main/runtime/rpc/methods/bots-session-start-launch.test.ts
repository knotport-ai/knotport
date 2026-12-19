import { beforeEach, describe, expect, it, vi } from 'vitest'
import { BotSessionStart } from '../../../../shared/rpc-contract/bots-params'
import { makeTestBot } from '../../../bots/bot.test-fixture'
import type * as BotChatSessionModule from '../../../bots/bot-chat-session'
import type * as BotChatTreeHostModule from '../../../bots/bot-chat-tree-host'
import type * as BotShareChatsModule from '../../../bots/team-share/bot-share-chats'
import type * as BotsAgentChoicesModule from './bots-agent-choices'
import type { Bot } from '../../../../shared/bot-types'
import type { RpcContext } from '../core'
import { BOT_METHODS } from './bots'

const mocks = vi.hoisted(() => ({
  startBotSession: vi.fn<(...args: unknown[]) => Promise<string>>(async () => 'started-session-1'),
  startBotShareSession: vi.fn<(...args: unknown[]) => Promise<string>>(
    async () => 'shared-session-1'
  ),
  openEmptyBotChat: vi.fn<(...args: unknown[]) => Promise<string | null>>(async () => null),
  showBotSessionTab: vi.fn<(...args: unknown[]) => Promise<void>>(async () => undefined),
  rememberExplicitAgent: vi.fn(),
  hostOffersNewChatAgent: vi.fn<(...args: unknown[]) => Promise<boolean>>(async () => true)
}))

vi.mock('../../../bots/bot-chat-session', async (importOriginal) => {
  const original = await importOriginal<typeof BotChatSessionModule>()
  return {
    ...original,
    startBotSession: mocks.startBotSession
  }
})

vi.mock('../../../bots/team-share/bot-share-session-start', () => ({
  startBotShareSession: mocks.startBotShareSession
}))

vi.mock('../../../bots/bot-chat-tree-host', async (importOriginal) => {
  const original = await importOriginal<typeof BotChatTreeHostModule>()
  return {
    ...original,
    openEmptyBotChat: mocks.openEmptyBotChat,
    runtimeBotChatTreeHost: vi.fn(() => ({}))
  }
})

vi.mock('../../../bots/bot-session-tab-show', () => ({
  showBotSessionTab: mocks.showBotSessionTab
}))

vi.mock('../../../bots/bot-explicit-agent', () => ({
  rememberExplicitAgent: mocks.rememberExplicitAgent
}))

vi.mock('./bots-agent-choices', async (importOriginal) => {
  const original = await importOriginal<typeof BotsAgentChoicesModule>()
  return {
    ...original,
    hostOffersNewChatAgent: mocks.hostOffersNewChatAgent
  }
})

vi.mock('../../../bots/team-share/bot-share-chats', async (importOriginal) => {
  const original = await importOriginal<typeof BotShareChatsModule>()
  return {
    ...original,
    emptyChatReusableBy: vi.fn(() => () => true)
  }
})

const SESSION_START_METHOD = BOT_METHODS.find((method) => method.name === 'bots.session.start')!

function contextFor(bot: Bot, callerScope: RpcContext['callerScope'] = { kind: 'owner' }) {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: bots.session.start reads only bots.assertEnabled and bots.list.
  const runtime = {
    bots: {
      assertEnabled: () => {},
      list: () => [bot]
    }
  } as unknown as RpcContext['runtime']
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test context provides runtime and scope for the method handler.
  return { runtime, callerScope } as RpcContext
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.openEmptyBotChat.mockResolvedValue(null)
  mocks.startBotSession.mockResolvedValue('started-session-1')
  mocks.startBotShareSession.mockResolvedValue('shared-session-1')
})

describe('BotSessionStart schema', () => {
  it('accepts optional launch with model and effort options and preserves omitted launch', () => {
    expect(BotSessionStart.safeParse({ botId: 'bot-1' }).success).toBe(true)
    expect(
      BotSessionStart.safeParse({
        botId: 'bot-1',
        fresh: true,
        agent: 'claude',
        launch: { model: 'claude-sonnet-4-6', options: { effort: 'high' } }
      })
    ).toMatchObject({
      success: true,
      data: {
        botId: 'bot-1',
        fresh: true,
        agent: 'claude',
        launch: { model: 'claude-sonnet-4-6', options: { effort: 'high' } }
      }
    })
    expect(
      BotSessionStart.safeParse({
        botId: 'bot-1',
        launch: { options: { effort: 'medium' } }
      }).success
    ).toBe(true)
  })

  it('rejects malformed launch payloads cleanly', () => {
    const invalidLaunches: unknown[] = [
      'claude-sonnet-4-6',
      { model: '' },
      { model: 'bad\0model' },
      { model: 'claude-sonnet-4-6', unexpectedKey: true },
      { options: { effort: '' } },
      { options: { effort: 42 } },
      { options: { permissionMode: 'full-access' } },
      { options: { model: 'claude-sonnet-4-6' } },
      {
        options: Object.fromEntries(Array.from({ length: 33 }, (_, i) => [`opt${i}`, 'value']))
      }
    ]
    for (const launch of invalidLaunches) {
      expect(BotSessionStart.safeParse({ botId: 'bot-1', launch }).success).toBe(false)
    }
  })
})

describe('bots.session.start launch seeding', () => {
  it('seeds a fresh session with explicit launch without mutating the bot or reusing an empty chat', async () => {
    const bot = makeTestBot({
      id: 'bot-super',
      agent: 'claude',
      launch: { model: 'claude-opus-4-6', options: { effort: 'low' } },
      chiefOfStaff: {
        enabled: true,
        scopes: { bots: true, sessions: true, activity: true, connectors: true, delegate: true }
      }
    })
    mocks.openEmptyBotChat.mockResolvedValue('existing-empty-chat')

    const parsed = BotSessionStart.parse({
      botId: bot.id,
      launch: { model: 'claude-sonnet-4-6', options: { effort: 'high' } }
    })
    const reply = await SESSION_START_METHOD.handler(parsed, contextFor(bot, { kind: 'mobile' }))

    expect(reply).toEqual({ sessionId: 'started-session-1' })
    expect(mocks.openEmptyBotChat).not.toHaveBeenCalled()
    expect(mocks.startBotSession).toHaveBeenCalledTimes(1)
    const [, passedBot, passedInput] = mocks.startBotSession.mock.calls[0]!
    expect(passedBot).toMatchObject({
      id: bot.id,
      agent: 'claude',
      launch: { model: 'claude-sonnet-4-6', options: { effort: 'high' } }
    })
    expect(passedInput).toMatchObject({ explicitAgent: false })
    // Original saved bot record remains untouched.
    expect(bot.launch).toEqual({ model: 'claude-opus-4-6', options: { effort: 'low' } })
  })

  it('combines explicit agent override and launch cleanly on cold start', async () => {
    const bot = makeTestBot({
      id: 'bot-super',
      agent: 'claude',
      launch: { model: 'claude-opus-4-6', options: { effort: 'low' } }
    })

    const parsed = BotSessionStart.parse({
      botId: bot.id,
      fresh: true,
      agent: 'codex',
      launch: { model: 'gpt-5.4', options: { effort: 'xhigh' } }
    })
    await SESSION_START_METHOD.handler(parsed, contextFor(bot, { kind: 'mobile' }))

    expect(mocks.startBotSession).toHaveBeenCalledTimes(1)
    const [, passedBot, passedInput] = mocks.startBotSession.mock.calls[0]!
    expect(passedBot).toMatchObject({
      id: bot.id,
      agent: 'codex',
      launch: { model: 'gpt-5.4', options: { effort: 'xhigh' } }
    })
    expect(passedInput).toMatchObject({ explicitAgent: true, useBotDefaults: true })
    expect(mocks.rememberExplicitAgent).toHaveBeenCalledWith(
      expect.anything(),
      'started-session-1',
      'codex'
    )
  })

  it('preserves default empty-chat reuse and bot defaults when launch is omitted', async () => {
    const bot = makeTestBot({
      id: 'bot-super',
      agent: 'claude',
      launch: { model: 'claude-opus-4-6', options: { effort: 'medium' } }
    })
    mocks.openEmptyBotChat.mockResolvedValue('reused-empty-chat')

    const parsed = BotSessionStart.parse({ botId: bot.id })
    const reply = await SESSION_START_METHOD.handler(parsed, contextFor(bot))

    expect(reply).toEqual({ sessionId: 'reused-empty-chat' })
    expect(mocks.openEmptyBotChat).toHaveBeenCalledTimes(1)
    expect(mocks.startBotSession).not.toHaveBeenCalled()
    expect(mocks.showBotSessionTab).toHaveBeenCalledTimes(1)
  })
})
