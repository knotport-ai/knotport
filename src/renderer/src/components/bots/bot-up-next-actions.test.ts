import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import { botFailure } from '../../../../shared/bots/bot-failure-copy'
import type { Suggestion } from '../../../../shared/bots/bot-look-around'
import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'
import type * as BotHosts from '@/lib/bot-hosts'
import { startSuggestion } from './bot-up-next-actions'

const { rpc, openHome, openItem, toastError, toastMessage } = vi.hoisted(() => ({
  rpc: vi.fn(),
  openHome: vi.fn(async () => true),
  openItem: vi.fn(),
  toastError: vi.fn(),
  toastMessage: vi.fn()
}))
const chief = makeTestBot({ id: 'chief', name: 'Chief' })
const docs = makeTestBot({ id: 'docs', name: 'Docs' })

vi.mock('@/lib/bot-hosts', async (original) => ({
  ...(await original<typeof BotHosts>()),
  callBotRpc: rpc
}))
vi.mock('@/lib/bot-catalog', () => ({ openBotHomeTab: openHome }))
vi.mock('@/lib/bot-catalog-snapshot', () => ({ readHostBots: () => [chief, docs] }))
vi.mock('./items/bot-item-open', () => ({ openBotItem: openItem }))
vi.mock('sonner', () => ({ toast: { error: toastError, message: toastMessage } }))

beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => {}))
afterEach(() => {
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

const own: Suggestion = {
  id: 's-1',
  title: 'Fix the dead link',
  why: 'It is on the front page.',
  ask: 'Fix it.',
  revision: 'rev-1',
  createdAt: 1
}
const handed: Suggestion = {
  ...own,
  assigneeBotId: 'docs',
  workKind: 'change',
  proposalId: 'p-1'
}

describe('Start in a bot’s Up next', () => {
  it('opens the item of the bot that started on it', async () => {
    rpc.mockResolvedValueOnce({ ask: 'Do it.', botId: 'docs', started: { itemUid: 'item-1' } })
    await startSuggestion(chief, handed)
    // All of what was on screen, so its host starts that or nothing.
    expect(rpc).toHaveBeenCalledExactlyOnceWith(chief, 'bots.suggestions.start', {
      botId: 'chief',
      suggestionId: 's-1',
      executorBotId: 'docs',
      workKind: 'change',
      revision: 'rev-1',
      proposalId: 'p-1'
    })
    // Its Home, with nothing in the message box: the work has begun.
    expect(openHome).toHaveBeenCalledExactlyOnceWith(docs)
    expect(openItem).toHaveBeenCalledExactlyOnceWith(docs, 'item-1')
  })

  it('stays where it is for the bot’s own', async () => {
    rpc.mockResolvedValueOnce({ ask: 'Do it.', botId: 'chief', started: { itemUid: 'item-1' } })
    await startSuggestion(chief, own)
    expect(rpc.mock.calls[0]![2]).toEqual({
      botId: 'chief',
      suggestionId: 's-1',
      executorBotId: 'chief',
      workKind: null,
      revision: 'rev-1'
    })
    expect(openHome).not.toHaveBeenCalled()
    expect(openItem).toHaveBeenCalledExactlyOnceWith(chief, 'item-1')
    expect(toastMessage).not.toHaveBeenCalled()
  })

  it('opens the item that did it already, whichever bot has that, and says so', async () => {
    const started = { itemUid: 'item-7', covered: true }
    rpc.mockResolvedValueOnce({ ask: '', botId: 'docs', started })
    await startSuggestion(chief, own)
    expect(openHome).toHaveBeenCalledExactlyOnceWith(docs)
    expect(openItem).toHaveBeenCalledExactlyOnceWith(docs, 'item-7')
    expect(toastMessage).toHaveBeenCalledExactlyOnceWith('Already open')
  })

  it('says that it changed since it was shown, and opens nothing', async () => {
    rpc.mockRejectedValueOnce(
      new RuntimeRpcCallError({
        id: '1',
        ok: false,
        error: {
          code: 'invalid_argument',
          message: 'changed',
          data: { botFailure: botFailure('suggestionChanged') }
        },
        _meta: { runtimeId: 'r' }
      })
    )
    await startSuggestion(chief, handed)
    expect(toastError).toHaveBeenCalledExactlyOnceWith(
      'This suggestion changed since you saw it, so nothing was started. Check it, then start it again.'
    )
    expect([openHome.mock.calls, openItem.mock.calls]).toEqual([[], []])
  })

  it('puts what nothing started in the message box of the bot it is for', async () => {
    rpc.mockResolvedValueOnce({ ask: 'Do it.', botId: 'docs' })
    await startSuggestion(chief, own)
    expect(openHome).toHaveBeenCalledExactlyOnceWith(docs, { draft: 'Do it.' })
    expect(openItem).not.toHaveBeenCalled()
  })

  it('does as before with a host that says only what to ask', async () => {
    rpc.mockResolvedValueOnce({ ask: 'Do it.' })
    await startSuggestion(chief, own)
    expect(openHome).toHaveBeenCalledExactlyOnceWith(chief, { draft: 'Do it.' })
  })

  it('says why the bot can’t start, and opens nothing', async () => {
    rpc.mockRejectedValueOnce(
      new RuntimeRpcCallError({
        id: '1',
        ok: false,
        error: {
          code: 'invalid_argument',
          message: 'paused',
          data: { botFailure: botFailure('proposalBotPaused', { bot: 'Docs' }) }
        },
        _meta: { runtimeId: 'r' }
      })
    )
    await startSuggestion(chief, own)
    expect(toastError).toHaveBeenCalledExactlyOnceWith(
      'Docs is paused, so it can’t start on this. Resume it first.'
    )
    rpc.mockRejectedValueOnce(new Error('no_longer_listed'))
    await startSuggestion(chief, own)
    expect(toastError).toHaveBeenLastCalledWith('That suggestion is no longer listed.')
    expect([openHome.mock.calls, openItem.mock.calls]).toEqual([[], []])
  })
})
