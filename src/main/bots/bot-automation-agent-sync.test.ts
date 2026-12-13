import { describe, expect, it, vi } from 'vitest'
import { makeTestBot } from './bot.test-fixture'
import { syncBotAutomationAgents } from './bot-automation-agent-sync'

describe('automations after Switch Home Chat and future chats', () => {
  it('moves the automations that follow the bot and keeps one with its own agent', async () => {
    const bot = makeTestBot({ id: 'bot-1', agent: 'codex' })
    const following = { id: 'follows', agentId: 'claude', bot: { botId: 'bot-1' } }
    const pinned = {
      id: 'pinned',
      agentId: 'claude',
      bot: { botId: 'bot-1', runsIn: 'new', agentSetup: { agent: 'claude' } }
    }
    const elsewhere = { id: 'other-bot', agentId: 'claude', bot: { botId: 'bot-2' } }
    const update = vi.fn(async () => {})

    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the sync reads only id, agentId and bot from an automation.
    await syncBotAutomationAgents([following, pinned, elsewhere] as never, bot, update)

    expect(update.mock.calls).toEqual([['follows', 'codex']])
  })
})
