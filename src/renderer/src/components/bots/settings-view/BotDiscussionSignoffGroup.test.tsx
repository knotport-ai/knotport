// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { BOT_AGENTS, type Bot } from '../../../../../shared/bot-types'
import { resetChatClientStoreForTest } from '../../people/chat-client-store'
import { ALICE } from '../../people/delegations/discussion-test-data'
import { BotDiscussionSignoffGroup } from './BotDiscussionSignoffGroup'

afterEach(cleanup)

it.each(BOT_AGENTS)('offers the sign-off setting to a bot on %s', async (agent) => {
  const listSignoffPolicies = vi.fn(async () => ({ ok: true, value: [] }))
  const chat = {
    snapshot: async () => ({ status: 'ready', accountId: ALICE, conversationsByPeer: {} }),
    onChanged: () => () => undefined,
    listSignoffPolicies
  }
  Object.assign(window, { api: { chat } })
  resetChatClientStoreForTest()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the group reads only these members of the bot.
  const bot = { id: 'bot_1', agent } as Bot
  render(
    <TooltipProvider>
      <BotDiscussionSignoffGroup bot={bot} />
    </TooltipProvider>
  )
  expect(await screen.findByText('Discussion sign-off')).toBeTruthy()
  expect(listSignoffPolicies).toHaveBeenCalledWith({ botId: 'bot_1' })
})
