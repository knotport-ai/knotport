import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  normalizeCommandPositionals,
  parseArgs,
  validateCommandAndFlags
} from '../../arguments/args'
import { specPaths } from '../../discovery/command-spec'
import { dispatch } from '../../dispatch/dispatch'
import { RuntimeClient } from '../../runtime/client'
import { COMMAND_SPECS } from '../../specs'
import type { DispatchTokenUsage } from '../../../shared/orchestration/dispatch-token-usage'

const COMMAND_PATHS = COMMAND_SPECS.flatMap((spec) => specPaths(spec))

const USAGE: DispatchTokenUsage = {
  dispatch_id: 'ctx_usage_out',
  input_tokens: 1200,
  output_tokens: 300,
  cached_input_tokens: 5000,
  cache_write_input_tokens: 0,
  reports: 3,
  sources: ['codex-structured'],
  unreported_fields: ['cache_write_input_tokens'],
  updated_at: '2026-12-01T12:00:05Z',
  sessions: [
    {
      session_key: 'session:thread',
      source: 'codex-structured',
      input_tokens: 1200,
      output_tokens: 300,
      cached_input_tokens: 5000,
      cache_write_input_tokens: 0,
      reports: 3,
      updated_at: '2026-12-01T12:00:05Z'
    }
  ]
}

async function run(argv: string[], result: Record<string, unknown>) {
  const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined)
  const client = new RuntimeClient('/tmp/knotport-unused', 1_000, null, null)
  vi.spyOn(client, 'call').mockResolvedValue({
    id: 'req_1',
    ok: true,
    result,
    _meta: { runtimeId: 'rt_test' }
  })
  const parsed = normalizeCommandPositionals(
    COMMAND_SPECS,
    parseArgs(argv, COMMAND_PATHS, COMMAND_SPECS)
  )
  validateCommandAndFlags(COMMAND_SPECS, parsed)
  await dispatch(parsed.commandPath, {
    flags: parsed.flags,
    client,
    cwd: '/tmp',
    json: Boolean(parsed.flags.get('json')),
    rawArgs: argv
  })
  return logSpy.mock.calls.map((call) => String(call[0]))
}

describe('Dispatch token usage in show output', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  const shown = {
    dispatch: { id: 'ctx_usage_out', task_id: 'task_usage_out', status: 'dispatched' },
    usage: USAGE
  }

  it('prints the full usage object in dispatch-show --json', async () => {
    const [line] = await run(
      ['orchestration', 'dispatch-show', '--task', 'task_usage_out', '--json'],
      shown
    )
    expect(JSON.parse(line ?? '')).toMatchObject({ result: { usage: USAGE } })
  })

  it('prints a usage line in dispatch-show text, marking unreported fields', async () => {
    const lines = await run(['orchestration', 'dispatch-show', '--task', 'task_usage_out'], shown)
    expect(lines.join('\n')).toBe(
      'ctx_usage_out task=task_usage_out [dispatched]\nUsage: in=1200 out=300 cached=5000 cache_write=?'
    )
  })

  it('prints usage totals in the concise worker-show --json view', async () => {
    const [line] = await run(
      ['orchestration', 'worker-show', '--dispatch', 'ctx_usage_out', '--json'],
      {
        dispatch: { id: 'ctx_usage_out', taskId: 'task_usage_out', status: 'dispatched' },
        worker: { state: 'running', stage: 'ready', agentTerminalHandle: null },
        usage: USAGE
      }
    )
    const { dispatch_id: _dispatchId, sessions: _sessions, ...totals } = USAGE
    expect(JSON.parse(line ?? '').result.usage).toEqual(totals)
  })
})
