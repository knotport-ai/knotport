// @vitest-environment happy-dom
// Rows of several bots moved at once: each bot's host may refuse for its own reason, and all of them show.
// A yes said again counts as an answer to what was refused, so none may go unseen.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type * as BotHosts from '@/lib/bot-hosts'
import { TooltipProvider } from '@/components/ui/tooltip'
import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'
import { useAppStore } from '@/store/index'
import { botFailure } from '../../../../../shared/bots/bot-failure-copy'
import type { BotItem } from '../../../../../shared/bots/bot-items'
import { groupBotItems } from '../../../../../shared/bots/bot-item-groups'
import { makeTestBotItem } from '../../../../../shared/bots/bot-item.test-fixture'
import { makeTestBot } from '../../../../../shared/bots/bot.test-fixture'
import { createGlobalSettingsFixture } from '../../../../../shared/settings/global-settings-test-fixture'

const { rpc, toastError } = vi.hoisted(() => ({ rpc: vi.fn(), toastError: vi.fn() }))
vi.mock('@/lib/bot-hosts', async (original) => ({
  ...(await original<typeof BotHosts>()),
  callBotRpc: rpc
}))
vi.mock('sonner', () => ({ toast: { error: toastError } }))

import { BotItemsList, type BotItemsListMembers } from './BotItemsList'

const NOW = Date.parse('2026-11-20T12:00:00Z')
const BOTS = ['api', 'docs', 'web'].map((id) => makeTestBot({ id, name: id }))
const ITEMS = BOTS.map(({ id, name }, index) =>
  makeTestBotItem(index + 1, {
    status: 'planned',
    lastActivityAt: NOW,
    owner: { botId: id, name }
  })
)
const botOf = ({ owner }: BotItem) => BOTS.find(({ id }) => id === owner.botId)!
const GROUP: BotItemsListMembers = {
  foldKey: 'group',
  botOf,
  seenOf: () => 'e10',
  needBot: () => BOTS[0]!,
  placeOf: () => null
}
const refusedBeside = (title: string) =>
  new RuntimeRpcCallError({
    id: 'r1',
    ok: false,
    error: {
      code: 'bot_failure',
      message: 'It may already be this work.',
      data: { botFailure: botFailure('proposalBeside', { title, confirm: 'told-1' }) }
    },
    _meta: { runtimeId: 'host' }
  })

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  useAppStore.setState({ settings: createGlobalSettingsFixture() })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  useAppStore.setState({ settings: null })
})

it('shows why each bot’s host refused, once each, and keeps the rows checked', async () => {
  const beside: Record<string, string> = { api: 'See to the lease', docs: 'Reword the guide' }
  rpc.mockImplementation(async ({ id }: { id: string }, method: string) => {
    if (method === 'bots.items.owner.status' && beside[id]) {
      throw refusedBeside(beside[id])
    }
    return {}
  })
  render(
    <BotItemsList
      allClear={null}
      bot={GROUP}
      groups={groupBotItems(ITEMS, null, NOW, 'e10')}
      seenEventId="e10"
      closedTotal={0}
      onMoreClosed={null}
      staleDays={null}
      now={NOW}
      onOpen={() => {}}
    />,
    { wrapper: TooltipProvider }
  )
  fireEvent.click(screen.getByRole('button', { name: /^Planned/ }))
  const boxes = () => screen.getAllByRole('checkbox', { name: /^Select/ })
  boxes().forEach((box) => fireEvent.click(box))
  expect(screen.getByText('3 selected')).toBeTruthy()
  fireEvent.keyDown(screen.getByRole('button', { name: 'Move to' }), { key: 'Enter' })
  await act(async () =>
    fireEvent.click(await screen.findByRole('menuitem', { name: 'In progress' }))
  )
  expect(rpc.mock.calls.filter(([, method]) => method === 'bots.items.owner.status')).toHaveLength(
    3
  )
  const told = toastError.mock.calls.flat().toSorted()
  expect(told).toHaveLength(2)
  expect(told[0]).toContain(beside.docs)
  expect(told[1]).toContain(beside.api)
  expect(screen.getByText('3 selected')).toBeTruthy()
})
