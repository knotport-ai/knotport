// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { botFailure, type BotFailure } from '../../../src/shared/bots/bot-failure-copy'
import type { Suggestion } from '../../../src/shared/bots/bot-look-around'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import { useBotUpNext } from './use-bot-up-next'

// What Start does with the host's answer: the item where a bot began on it, else the message box of the
// bot it is for, else the host's reason.
vi.mock('../i18n/use-mobile-translation', () => ({
  useMobileTranslation: () => (_key: string, fallback: string) => fallback
}))
vi.mock('../platform/haptics/haptics', () => ({ triggerError: vi.fn(), triggerSelection: vi.fn() }))

const sendRequest = vi.fn()
// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: starting a suggestion only sends one request
const client = { sendRequest } as unknown as RpcClient
const onStart = vi.fn()
const onStarted = vi.fn()
const showToast = vi.fn()
const refresh = vi.fn()

let root: Root
let start: ((item: Suggestion) => void) | null
function Harness() {
  start = useBotUpNext({
    client,
    botId: 'chief',
    upNext: undefined,
    showing: false,
    showToast,
    onStart,
    onStarted,
    refresh,
    online: true
  }).start
  return null
}

beforeEach(() => {
  root = createRoot(document.createElement('div'))
  act(() => root.render(<Harness />))
})
afterEach(() => {
  act(() => root.unmount())
  vi.clearAllMocks()
})

type Reply =
  | {
      ok: true
      result: { ask: string; botId?: string; started?: { itemUid: string; covered?: true } }
    }
  | { ok: false; error: { code: string; message: string; data?: { botFailure: BotFailure } } }
const answers = (reply: Reply) =>
  sendRequest.mockResolvedValueOnce({ id: '1', _meta: { runtimeId: 'r' }, ...reply })
const shown: Suggestion = {
  id: 's-1',
  title: 'Fix the dead link',
  why: 'It is on the front page.',
  ask: 'Do it.',
  workKind: 'change',
  assigneeBotId: 'docs',
  proposalId: 'p-1',
  revision: 'rev-1',
  createdAt: 1
}
const pressStart = () => act(async () => start?.(shown))

it('opens the item where the bot it is for began on it', async () => {
  answers({ ok: true, result: { ask: 'Do it.', botId: 'docs', started: { itemUid: 'item-1' } } })
  await pressStart()
  expect(sendRequest.mock.calls[0]?.slice(0, 2)).toEqual([
    'bots.suggestions.start',
    // All of what was on screen, so its computer starts that or nothing.
    {
      botId: 'chief',
      suggestionId: 's-1',
      executorBotId: 'docs',
      workKind: 'change',
      revision: 'rev-1',
      proposalId: 'p-1'
    }
  ])
  expect(onStarted).toHaveBeenCalledExactlyOnceWith({
    botId: 'docs',
    itemUid: 'item-1',
    covered: false
  })
  expect(onStart).not.toHaveBeenCalled()
})

it('names the item that did it already, whichever bot has that', async () => {
  answers({
    ok: true,
    result: { ask: '', botId: 'api', started: { itemUid: 'item-7', covered: true } }
  })
  await pressStart()
  expect(onStarted).toHaveBeenCalledExactlyOnceWith({
    botId: 'api',
    itemUid: 'item-7',
    covered: true
  })
})

it('starts nothing once it says something else, and reads the list again', async () => {
  answers({
    ok: false,
    error: {
      code: 'invalid_argument',
      message: 'changed',
      data: { botFailure: botFailure('suggestionChanged') }
    }
  })
  await pressStart()
  expect(showToast.mock.calls[0]?.[0]).toBe(
    'This suggestion changed since you saw it, so nothing was started. Check it, then start it again.'
  )
  expect(refresh).toHaveBeenCalledOnce()
  expect([onStart.mock.calls, onStarted.mock.calls]).toEqual([[], []])
})

it('puts what nothing began in the message box of the bot it is for', async () => {
  answers({ ok: true, result: { ask: 'Do it.', botId: 'docs' } })
  await pressStart()
  expect(onStart).toHaveBeenCalledExactlyOnceWith('Do it.', 'docs')
  expect(onStarted).not.toHaveBeenCalled()
})

it('takes a computer that says only what to ask as before', async () => {
  answers({ ok: true, result: { ask: 'Do it.' } })
  await pressStart()
  expect(onStart).toHaveBeenCalledExactlyOnceWith('Do it.', 'chief')
})

it('says why the bot can’t begin, and puts nothing anywhere', async () => {
  answers({
    ok: false,
    error: {
      code: 'invalid_argument',
      message: 'paused',
      data: { botFailure: botFailure('proposalBotPaused', { bot: 'Docs' }) }
    }
  })
  await pressStart()
  expect(showToast.mock.calls[0]?.[0]).toBe(
    'Docs is paused, so it can’t start on this. Resume it first.'
  )
  answers({ ok: false, error: { code: 'invalid_argument', message: 'no_longer_listed' } })
  await pressStart()
  expect(showToast.mock.calls[1]?.[0]).toBe('That suggestion is no longer listed.')
  expect([onStart.mock.calls, onStarted.mock.calls]).toEqual([[], []])
})
