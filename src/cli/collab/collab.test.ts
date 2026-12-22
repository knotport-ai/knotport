import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  findCommandSpec,
  normalizeCommandPositionals,
  parseArgs,
  validateCommandAndFlags
} from '../arguments/args'
import { specPaths } from '../discovery/command-spec'
import { RuntimeClient } from '../runtime/client'
import { COMMAND_SPECS } from '../specs'
import { COLLAB_COMMAND_SPECS } from '../specs/collab'
import { COLLAB_HANDLERS } from './collab'
import { COLLAB_HANDLER_GROUP } from './collab-handler-group'

const signal = {
  id: 's_1',
  label: 'Codex · tests',
  intent: 'Test host ids',
  touching: [],
  assumes: ['It is 16 long'],
  state: 'editing',
  updatedAt: 1,
  mine: false
}
const consensus = {
  id: 'c_1',
  number: 12,
  state: 'conflicting',
  weight: 'working',
  claim: 'Host ids are 22 long',
  why: 'Published format',
  rejected: ['16'],
  keptNote: null,
  updatedAt: '2026-12-01T00:00:00.000Z',
  conflict: {
    question: 'How long is a host id?',
    why: 'Only one can hold',
    proposal: null,
    sides: [{ label: 'Codex', stance: 'It is 16 long' }]
  }
}
const RESULTS: Record<string, unknown> = {
  'collab.signal.set': { signal, peers: [signal], check: 'queued' },
  'collab.signal.clear': { cleared: true },
  'collab.signal.list': { signals: [signal] },
  'collab.consensus.read': { lines: ['#12 Host ids are 22 long'], more: 3, consensus: null },
  'collab.consensus.propose': { consensus },
  'collab.consensus.challenge': { consensus }
}

const client = new RuntimeClient('/nowhere', 1000, null, null)
let printed: string[]
const calls = vi.fn(async (_method: string, _params?: unknown) => ({}))
beforeEach(() => {
  printed = []
  calls.mockReset()
  vi.spyOn(client, 'call').mockImplementation(calls as unknown as typeof client.call)
  calls.mockImplementation(async (method: string) => ({
    ok: true,
    id: 'call',
    result: RESULTS[method],
    _meta: { runtimeId: 'runtime-1' }
  }))
  vi.spyOn(console, 'log').mockImplementation((line: string) => void printed.push(line))
})
afterEach(() => vi.restoreAllMocks())

/** Runs a command line the way the CLI does, and returns the call it made. */
async function run(...argv: string[]): Promise<unknown[] | undefined> {
  const parsed = normalizeCommandPositionals(
    COMMAND_SPECS,
    parseArgs(argv, COMMAND_SPECS.flatMap(specPaths), COMMAND_SPECS)
  )
  validateCommandAndFlags(COMMAND_SPECS, parsed)
  await COLLAB_HANDLERS[parsed.commandPath.join(' ')]!({
    flags: parsed.flags,
    client,
    cwd: '/work',
    json: false
  })
  return calls.mock.calls.at(-1)
}

describe('knotport collab', () => {
  it('routes every command it documents', () => {
    const paths = COLLAB_COMMAND_SPECS.map((spec) => spec.path.join(' '))
    expect(paths.toSorted()).toEqual([...COLLAB_HANDLER_GROUP.keys].toSorted())
    expect(paths.toSorted()).toEqual(Object.keys(COLLAB_HANDLERS).toSorted())
    expect(findCommandSpec(COMMAND_SPECS, ['collab', 'signal', 'set'])).toBeDefined()
  })

  it('sends every line of a signal in plain words', async () => {
    const call = await run(
      'collab',
      'signal',
      'set',
      '--intent',
      'Loosen host ids',
      '--touching',
      'the parser',
      '--assumes',
      'It is 22 long',
      '--assumes',
      'Old ids stay valid',
      '--state',
      'exploring'
    )
    expect(call).toEqual([
      'collab.signal.set',
      {
        intent: 'Loosen host ids',
        touching: ['the parser'],
        assumes: ['It is 22 long', 'Old ids stay valid'],
        state: 'exploring'
      }
    ])
    expect(printed.join('\n')).toContain('Codex · tests: Test host ids [editing]')
    expect(printed.join('\n')).toContain('assumes: It is 16 long')
  })

  it('clears and lists signals', async () => {
    expect((await run('collab', 'signal', 'clear'))?.[0]).toBe('collab.signal.clear')
    expect((await run('collab', 'signal', 'list'))?.[0]).toBe('collab.signal.list')
  })

  it.each(['12', '#12', 'c_abcdefgh'])('reads the entry named %s', async (id) => {
    expect(await run('collab', 'consensus', 'read', id)).toEqual(['collab.consensus.read', { id }])
  })

  it('reads the index, and searches it', async () => {
    expect(await run('collab', 'consensus', 'read')).toEqual(['collab.consensus.read', {}])
    expect(printed.join('\n')).toContain(
      "3 more; use knotport collab consensus read --search '...'"
    )
    expect(await run('collab', 'consensus', 'read', '--search', 'relay')).toEqual([
      'collab.consensus.read',
      { search: 'relay' }
    ])
  })

  it('proposes with everything that was turned down', async () => {
    const call = await run(
      'collab',
      'consensus',
      'propose',
      '--claim',
      'Host ids are 22 long',
      '--why',
      'Format',
      '--rejected',
      '16',
      '--rejected',
      '32',
      '--weight',
      'firm',
      '--supersedes',
      '#3'
    )
    expect(call?.[1]).toEqual({
      claim: 'Host ids are 22 long',
      why: 'Format',
      rejected: ['16', '32'],
      weight: 'firm',
      supersedes: '#3'
    })
  })

  it('challenges a consensus or a signal, and not both', async () => {
    const because = ['--because', 'The format says so']
    expect((await run('collab', 'consensus', 'challenge', '12', ...because))?.[1]).toEqual({
      id: '12',
      because: 'The format says so'
    })
    expect(
      (
        await run(
          'collab',
          'consensus',
          'challenge',
          '--signal',
          's_1',
          ...because,
          '--propose',
          'Accept both'
        )
      )?.[1]
    ).toEqual({ signalId: 's_1', because: 'The format says so', propose: 'Accept both' })
    await expect(run('collab', 'consensus', 'challenge', ...because)).rejects.toThrow('Name one')
    await expect(
      run('collab', 'consensus', 'challenge', '12', '--signal', 's_1', ...because)
    ).rejects.toThrow('Name one')
  })

  it('shows what an open conflict is about', async () => {
    calls.mockResolvedValueOnce({
      ok: true,
      id: 'call',
      result: { lines: [], more: 0, consensus },
      _meta: { runtimeId: 'runtime-1' }
    })
    await run('collab', 'consensus', 'read', '12')
    expect(printed.join('\n')).toContain('Waiting for the owner: How long is a host id?')
    expect(printed.join('\n')).toContain('Codex: "It is 16 long"')
  })
})
