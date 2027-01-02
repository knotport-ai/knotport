import { afterEach, expect, it, vi } from 'vitest'
import { normalizeCommandPositionals, parseArgs, validateCommandAndFlags } from '../arguments/args'
import { specPaths } from '../discovery/command-spec'
import type { HandlerContext } from '../dispatch/dispatch'
import { COMMAND_SPECS } from '../specs'
import { BOT_WORK_HANDLERS } from './bot-work'

const COMMAND_PATHS = COMMAND_SPECS.flatMap((spec) => specPaths(spec))

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

async function run(...argv: string[]) {
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
  const parsed = normalizeCommandPositionals(
    COMMAND_SPECS,
    parseArgs(['bot', 'report-told', ...argv], COMMAND_PATHS, COMMAND_SPECS)
  )
  validateCommandAndFlags(COMMAND_SPECS, parsed)
  const call = vi.fn(async (_method: string, { messageIds }: { messageIds: string[] }) => ({
    ok: true,
    result: { told: messageIds }
  }))
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handler uses only these flags, cwd, json and client.call.
  const context = {
    cwd: '.',
    json: false,
    flags: parsed.flags,
    client: { call }
  } as unknown as HandlerContext
  await BOT_WORK_HANDLERS['bot report-told']!(context)
  return { sent: call.mock.calls, printed: log.mock.calls.flat().join('\n') }
}

it.each([
  ['one after another', ['msg_a', 'msg_b']],
  ['with commas', ['msg_a,msg_b']],
  ['with commas and spaces', ['msg_a,', 'msg_b']],
  ['as --id flags', ['--id', 'msg_a', '--id', 'msg_b']]
])('names every report given %s', async (_, argv) => {
  const { sent, printed } = await run(...argv)
  expect(sent).toEqual([
    ['bots.work.reportTold', expect.objectContaining({ messageIds: ['msg_a', 'msg_b'] })]
  ])
  expect(printed).toBe("Noted for msg_a, msg_b. Now tell your owner in this turn's reply.")
})
