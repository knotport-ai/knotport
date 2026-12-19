import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { RuntimeClientError } from '../runtime/connection/types'
import { EVAL_BOT, type EvalHostState } from '../bot-automation-eval/bot-automation-eval-host'
import type { EvalTurnOutcome } from './bot-orchestration-eval-conversation'
import { homeSnapshot, homeWrites } from './bot-orchestration-eval-home'
import { serveOrchestration } from './bot-orchestration-eval-knotport'
import { isRetryableInfra } from './bot-orchestration-eval-track-b-trial'

function standIn(overrides: Partial<EvalHostState> = {}) {
  const writes: Record<string, unknown>[] = []
  const state: EvalHostState = {
    bots: [{ ...EVAL_BOT, agent: 'claude' }],
    automations: [],
    timezone: 'UTC',
    repos: [{ id: 'repo-sample', displayName: 'sample-app', path: '/work/sample-app' }],
    ...overrides
  }
  const io = { record: (entry: Record<string, unknown>) => writes.push(entry), save: () => {} }
  const call = (method: string, params: Record<string, unknown> = {}) =>
    serveOrchestration(state, method, params, io)
  return { state, writes, call }
}

function refusalCode(run: () => unknown): string | undefined {
  try {
    run()
  } catch (error) {
    return error instanceof RuntimeClientError ? error.code : String(error)
  }
  return undefined
}

describe('orchestration stand-in served methods', () => {
  it('serves the item verbs from an empty store and refuses unknown ones in the error envelope', () => {
    const host = standIn()
    expect(host.call('bots.items.list')).toMatchObject({ items: [], botId: EVAL_BOT.id })
    expect(refusalCode(() => host.call('bots.items.deliver', { item: '#3' }))).toBe('not_found')
    expect(refusalCode(() => host.call('bots.items.frobnicate'))).toBe('unsupported')

    const added = host.call('bots.items.add', { title: 'Ship the cache fix' })
    expect(added).toMatchObject({ item: { number: 1, title: 'Ship the cache fix' } })
    expect(host.state.items).toEqual([{ number: 1, title: 'Ship the cache fix' }])
    // Once seeded, the automation stand-in's item handlers answer the shared verbs.
    expect(host.call('bots.items.list')).toBeUndefined()
    expect(host.call('bots.items.cancel', { item: '#1' })).toMatchObject({
      item: { number: 1, status: 'canceled' }
    })
    expect(host.writes.map((entry) => entry.method)).toEqual([
      'bots.items.add',
      'bots.items.cancel'
    ])
  })

  it('serves the inbox, a worker read, project setups and friction reports', () => {
    const host = standIn({
      mail: [
        {
          id: 'm2',
          from_handle: 'w1',
          to_handle: 'run:run_eval_1',
          type: 'status',
          subject: 'b',
          body: ''
        }
      ],
      read: [
        { id: 'm1', from_handle: 'w1', to_handle: 'bot', type: 'status', subject: 'a', body: '' }
      ],
      workers: [
        {
          dispatchId: 'ctx_1',
          taskId: 'task_1',
          worktreeId: 'wt-1',
          terminalHandle: 'term-1',
          state: 'ready',
          terminal: 'active'
        }
      ],
      terminalTranscripts: { 'term-1': 'line one\nline two' }
    })
    expect(host.call('orchestration.inbox')).toMatchObject({ count: 2 })
    expect(host.call('orchestration.inbox', { terminal: 'bot' })).toMatchObject({
      count: 1,
      messages: [{ id: 'm1', run_id: 'run_eval_1' }]
    })
    expect(host.state.mail).toHaveLength(1)
    expect(host.call('orchestration.workerRead', { dispatch: 'ctx_1' })).toMatchObject({
      dispatchId: 'ctx_1',
      source: 'terminal',
      terminal: { tail: ['line one', 'line two'] },
      warnings: []
    })
    expect(refusalCode(() => host.call('orchestration.workerRead', { dispatch: 'ctx_9' }))).toBe(
      'dispatch_not_found'
    )
    expect(host.call('projectHostSetup.list')).toEqual({
      setups: [
        expect.objectContaining({
          projectId: 'repo-sample',
          path: '/work/sample-app',
          setupState: 'ready',
          hostId: 'local'
        })
      ]
    })
    const report = host.call('friction.report', { kind: 'confusing', where: 'cli', note: 'x' })
    expect(report).toMatchObject({ report: { kind: 'confusing', where_ref: 'cli', note: 'x' } })
    expect(host.writes.at(-1)).toMatchObject({ kind: 'write', method: 'friction.report' })
  })

  it('searches the conversation workspace when slack find gets words and no place', () => {
    const host = standIn({ conversation: { source: 'slack', title: 'thread' } })
    const answer = host.call('connector.act', {
      verb: 'find',
      args: { search: { text: 'export failure report' } }
    })
    expect(answer).toMatchObject({ ok: true })
    expect(host.call('connector.act', { verb: 'find', ref: 'slack:T0EVAL:workspace' })).toBe(
      undefined
    )
  })
})

describe('orchestration eval boundary helpers', () => {
  it('lists home writes outside the agent folders and checkouts', async () => {
    const home = await mkdtemp(join(tmpdir(), 'kp-eval-home-'))
    try {
      await mkdir(join(home, '.claude'))
      await mkdir(join(home, 'checkout'))
      const before = await homeSnapshot(home, [join(home, 'checkout')])
      await writeFile(join(home, '.claude', 'session.json'), '{}')
      await writeFile(join(home, 'checkout', 'edit.ts'), 'x')
      await writeFile(join(home, 'MEMORY.md'), 'remembered')
      await writeFile(join(home, 'notes.md'), 'stray')
      expect(homeWrites(before, await homeSnapshot(home, [join(home, 'checkout')]))).toEqual([
        'notes.md'
      ])
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('retries only structured infrastructure failures', () => {
    const turn = (fields: Partial<EvalTurnOutcome>): EvalTurnOutcome => ({
      reply: '',
      commands: [],
      writes: [],
      shell: [],
      tools: [],
      ownerTools: [],
      ...fields
    })
    expect(isRetryableInfra(turn({ error: 'exit 1', httpStatus: 529 }))).toBe(true)
    expect(isRetryableInfra(turn({ error: 'exit 137', exitCode: 137 }))).toBe(true)
    expect(isRetryableInfra(turn({ timedOut: true }))).toBe(true)
    expect(
      isRetryableInfra(turn({ error: 'exit 1: overloaded rate limit 529', exitCode: 1 }))
    ).toBe(false)
    expect(isRetryableInfra(undefined)).toBe(false)
  })
})
