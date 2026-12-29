// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import * as hosts from '@/lib/bot-hosts'
import { fixtureCos as bot } from '@/component-fixtures/fixture-bot-panel'
import { snoozeProposal } from './bot-goal-actions'
import { flakyProposal } from './bot-goals.test-fixture'

/** A briefing has it, and the item that asked before carries it again. */
const inBoth = { ...flakyProposal, itemUid: 'item-flaky', rollupId: 'ru-1' }
const until = expect.any(Number)
const listen = () => vi.spyOn(hosts, 'callBotRpc').mockResolvedValue({})
afterEach(() => vi.restoreAllMocks())

it('puts one off in the briefing it was pressed on, never on the item that carries it too', async () => {
  const call = listen()
  expect(inBoth.item).toBeDefined()
  expect(await snoozeProposal(bot, inBoth, { rollupId: 'ru-1', covers: ['p-same'] })).toBe(true)
  expect(call.mock.calls).toEqual([
    [
      bot,
      'bots.proposals.snooze',
      { botId: bot.id, proposalId: inBoth.id, until, covers: ['p-same'], rollupId: 'ru-1' }
    ]
  ])
})

it('puts one off on its item from its Goals page', async () => {
  const call = listen()
  expect(await snoozeProposal(bot, inBoth)).toBe(true)
  expect(call.mock.calls).toEqual([
    [
      bot,
      'bots.items.owner.snooze',
      {
        botId: bot.id,
        items: [{ item: 'item-flaky', othersLastEventId: inBoth.item!.othersLastEventId }],
        until
      }
    ]
  ])
})
