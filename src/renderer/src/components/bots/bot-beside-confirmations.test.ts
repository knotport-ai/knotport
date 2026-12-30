// @vitest-environment happy-dom
// Every way this window says yes to a proposal: refused because something open may be that work, the owner
// reads what it is, and only their next yes to that same thing says they did.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'
import * as runtimeRpc from '@/runtime/rpc/calls/runtime-rpc-call'
import type * as BotHosts from '@/lib/bot-hosts'
import { BESIDE_READ_MS } from '../../../../shared/bots/bot-beside-confirm'
import { botFailure } from '../../../../shared/bots/bot-failure-copy'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import { startBoardItem } from '../task-page/board/start-board-item'
import { startSuggestion } from './bot-up-next-actions'
import { confirmGoalPlan, respondToProposal } from './goals/bot-goal-actions'
import { setBotItemsStatus } from './items/bot-item-bulk-writes'
import { answerSharedTaskQuestion } from './items/shared-task-requests-store'
import { commentOnBotItem } from './items/use-bot-items'

const { rpc, toastError } = vi.hoisted(() => ({ rpc: vi.fn(), toastError: vi.fn() }))
vi.mock('@/lib/bot-hosts', async (original) => ({
  ...(await original<typeof BotHosts>()),
  callBotRpc: rpc
}))
vi.mock('@/lib/bot-catalog', () => ({ openBotHomeTab: vi.fn(async () => true) }))
vi.mock('./items/bot-item-open', () => ({ openBotItem: vi.fn() }))
vi.mock('sonner', () => ({ toast: { error: toastError, message: vi.fn() } }))

const bot = makeTestBot({ id: 'api', name: 'Api' })
const refused = (confirm: string) =>
  new RuntimeRpcCallError({
    id: 'r1',
    ok: false,
    error: {
      code: 'bot_failure',
      message: 'It may already be this work.',
      data: { botFailure: botFailure('proposalBeside', { title: 'See to the lease', confirm }) }
    },
    _meta: { runtimeId: 'host' }
  })

/** `shows`: the refusal is a toast of its own, and not thrown to whoever draws it. */
const WAYS: [string, (id: string) => Promise<unknown>, { shows: boolean }][] = [
  [
    'Start in Up next',
    (id) => startSuggestion(bot, { id, title: 'T', why: 'W', ask: 'A', createdAt: 1 }),
    { shows: true }
  ],
  ['a card', (id) => respondToProposal(bot, id, 'accept'), { shows: true }],
  ['a plan', (id) => confirmGoalPlan(bot, id), { shows: false }],
  ['an answer on the item', (id) => commentOnBotItem(bot, id, 'Go ahead'), { shows: false }],
  ['In progress', (id) => setBotItemsStatus(bot, [id], 'working'), { shows: false }],
  ['Start on the board', (id) => startBoardItem(bot, id), { shows: true }],
  [
    'an answer in another chat',
    (id) => answerSharedTaskQuestion({ itemUid: id, event: 1, line: 0, option: 0 }),
    { shows: false }
  ]
]

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(runtimeRpc, 'callRuntimeRpc').mockImplementation(async (_target, method, params) =>
    method === 'bots.items.owner.sharedRequests'
      ? { tasks: [], approvals: [] }
      : rpc(bot, method, params)
  )
})
afterEach(() => {
  vi.restoreAllMocks()
  rpc.mockReset()
  toastError.mockReset()
  vi.useRealTimers()
})

it.each(WAYS)(
  '%s says back what its owner was told of, and nothing before',
  async (way, yes, { shows }) => {
    const id = `one ${way}`
    const sent = () => rpc.mock.calls.at(-1)![2]
    rpc.mockRejectedValueOnce(refused('told-1'))
    const failed = await yes(id).then(
      () => null,
      (error: unknown) => error
    )
    expect(sent()).not.toHaveProperty('confirmBeside')
    // Whoever called it is told, or the owner is at once, by the name of what is open.
    if (shows) {
      expect(toastError).toHaveBeenCalledExactlyOnceWith(
        expect.stringContaining('See to the lease')
      )
    } else {
      expect(failed).toBeInstanceOf(RuntimeRpcCallError)
    }
    // The second click of a double click comes before anybody could read that, and is refused the same.
    rpc.mockRejectedValueOnce(refused('told-1'))
    await yes(id).catch(() => {})
    expect(sent()).not.toHaveProperty('confirmBeside')
    rpc.mockResolvedValue({})
    vi.setSystemTime(Date.now() + BESIDE_READ_MS)
    await yes(`another ${way}`)
    expect(sent()).not.toHaveProperty('confirmBeside')
    await yes(id)
    expect(sent()).toMatchObject({ confirmBeside: ['told-1'] })
  }
)
