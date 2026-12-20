import { it, expect, vi, afterEach } from 'vitest'
import { BOT_ITEM_HANDLERS } from './bot-items'
import { RuntimeClientError } from '../runtime/connection/types'
import { agentBrokerUnavailableError } from '../runtime/connection/runtime-restarting-error'
import type { HandlerContext } from '../dispatch/dispatch'
import { reportCliError } from '../output/cli-error'

afterEach(() => vi.restoreAllMocks())
function run(command: string, call: ReturnType<typeof vi.fn>) {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handlers use only these flags, cwd, json and client.call.
  const ctx = {
    cwd: '.',
    json: true,
    flags: new Map([
      ['title', 'Report'],
      ['id', '1']
    ]),
    client: { call }
  } as unknown as HandlerContext
  return BOT_ITEM_HANDLERS[command]!(ctx)
}

it('exposes a structured unsent failure and requires a list read before a single explicit retry', async () => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
  const call = vi
    .fn()
    .mockRejectedValueOnce(agentBrokerUnavailableError())
    .mockResolvedValueOnce({ ok: true, result: { items: [] } })
    .mockResolvedValueOnce({ ok: true, result: { item: { number: 1 } } })
  await expect(run('bot item add', call)).rejects.toMatchObject({
    code: 'runtime_unavailable',
    data: {
      requestSent: false,
      itemTracking: 'not-sent',
      nextSteps: expect.arrayContaining([expect.stringContaining('bot item list')])
    }
  })
  expect(call).toHaveBeenCalledTimes(1)
  expect(log).not.toHaveBeenCalled()
  await run('bot item list', call)
  await run('bot item add', call)
  expect(call.mock.calls.map(([method]) => method)).toEqual([
    'bots.items.add',
    'bots.items.list',
    'bots.items.add'
  ])
})

it('keeps the unsent notice on the JSON wire and never recommends replay of an uncertain write', async () => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
  const unknown = new RuntimeClientError('runtime_unavailable', 'Lost response', {
    requestSent: true
  })
  const call = vi
    .fn()
    .mockRejectedValueOnce(agentBrokerUnavailableError())
    .mockRejectedValueOnce(unknown)
  try {
    await run('bot item set', call)
  } catch (error) {
    reportCliError(error, true)
  }
  expect(JSON.parse(log.mock.calls[0]![0])).toMatchObject({
    ok: false,
    error: {
      code: 'runtime_unavailable',
      data: {
        requestSent: false,
        itemTracking: 'not-sent',
        nextSteps: expect.arrayContaining([expect.stringContaining('bot item show')])
      }
    }
  })
  await expect(run('bot item add', call)).rejects.toBe(unknown)
  expect(call).toHaveBeenCalledTimes(2)
})
