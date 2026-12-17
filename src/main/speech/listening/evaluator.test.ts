import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { afterEach, expect, it, vi } from 'vitest'
import type { ListeningContext } from '../../../shared/speech/listening'
import { createEvaluator, streamSession } from './evaluator'
import { listeningPrompt } from './evaluation'
import { parseListeningDecision } from '../../../shared/speech/listening'
import { createIntentLoop } from './intent-loop'

const fake = vi.hoisted(() => ({
  models: new Map([
    ['Stream', { agentId: 'claude', model: 'test' }],
    ['Other', { agentId: 'other', model: 'test' }]
  ]),
  cold: vi.fn(async () => ({ action: 'ignore', evidence: [1, 1] })),
  prepare: vi.fn(async () => ({ ok: true })),
  spawn: vi.fn()
}))
vi.mock('../listening-suggestions', () => ({
  listeningModels: () => fake.models,
  prepareListeningEnvironment: fake.prepare,
  generateListeningTip: fake.cold
}))
vi.mock('../../text-generation/execution/managed-generation-binary', () => ({
  managedGenerationBinary: async () => null
}))
vi.mock('../../text-generation/execution/source-control-agent-launch', () => ({
  spawnSourceControlAgent: fake.spawn
}))
const context: ListeningContext = {
  transcript: [{ timestamp: 1, offset: 1, source: 'remote', text: 'Synthetic speech' }],
  newCount: 1,
  canCreate: true,
  userMessages: [],
  suggestions: []
}
// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The test catalog replaces store access.
const store = {} as Parameters<typeof createEvaluator>[0]
const host = { snapshot: 'Synthetic owner', topics: new Map() }
const trace = vi.fn()
const refresh = vi.fn(async () => {})
const output = '{"action":"ignore","evidence":[1,1]}'
afterEach(() => {
  vi.clearAllMocks()
})
it('warms on creation, refreshes context between turns and retires the stream on disposal', async () => {
  const session = { run: vi.fn(async () => output), close: vi.fn() }
  const open = vi.fn(async () => session)
  const evaluator = createEvaluator(store, undefined, 'Stream', host, trace, refresh, open)
  await Promise.resolve()
  expect(open).toHaveBeenCalledOnce()
  expect(session.run).not.toHaveBeenCalled()
  const signal = new AbortController().signal
  for (let i = 0; i < 2; i++) {
    await evaluator.evaluate(context, signal, performance.now())
  }
  expect(refresh).toHaveBeenCalledTimes(2)
  expect(session.run).toHaveBeenCalledTimes(2)
  expect(trace).toHaveBeenCalledWith('dispatch', expect.objectContaining({ mode: 'warm' }))
  expect(open).toHaveBeenCalledOnce()
  evaluator.dispose()
  await expect(evaluator.evaluate(context, signal, performance.now())).rejects.toThrow()
  expect(session.close).toHaveBeenCalledOnce()
  expect(fake.cold).not.toHaveBeenCalled()
})
it('uses the cold lane for unsupported or failed transports and never switches the chosen provider', async () => {
  const open = vi.fn(async () => {
    throw new Error('offline')
  })
  const signal = new AbortController().signal
  for (const model of ['Other', 'Stream']) {
    const evaluator = createEvaluator(store, undefined, model, host, trace, refresh, open)
    await evaluator.evaluate(context, signal, performance.now())
    evaluator.dispose()
  }
  expect(fake.cold).toHaveBeenCalledTimes(2)
  expect(open).toHaveBeenCalledOnce()
  const session = { run: vi.fn(async () => output), close: vi.fn() }
  const evaluator = createEvaluator(
    store,
    undefined,
    'Stream',
    host,
    trace,
    refresh,
    async () => session
  )
  const previous = fake.models.get('Stream')!
  fake.models.set('Stream', { agentId: 'other', model: 'test' })
  try {
    await expect(evaluator.evaluate(context, signal, performance.now())).rejects.toThrow('changed')
    expect(session.run).not.toHaveBeenCalled()
    expect(fake.cold).toHaveBeenCalledTimes(2)
  } finally {
    fake.models.set('Stream', previous)
    evaluator.dispose()
  }
})
it('holds the provider to an isolated tool-free launch without any transcript arguments', async () => {
  fake.spawn.mockImplementationOnce(() => {
    throw new Error('stub')
  })
  const evaluator = createEvaluator(store, undefined, 'Stream', host, trace, refresh)
  await evaluator.evaluate(context, new AbortController().signal, performance.now())
  const launch = fake.spawn.mock.calls[0]![0]
  expect(launch.args).toEqual(
    expect.arrayContaining([
      '--strict-mcp-config',
      '--tools',
      '',
      'dontAsk',
      '--no-session-persistence',
      '{"disableAllHooks":true}'
    ])
  )
  expect(launch.args.join(' ')).not.toContain('Synthetic speech')
  evaluator.dispose()
})

// Local fixture only. Same JSON protocol and subprocess in both paths.
// No provider, microphone, network or owner context participates.
function synthetic() {
  const child = spawn(process.execPath, [
    '-e',
    `
    const lines=require('node:readline').createInterface({input:process.stdin})
    lines.on('line',line=>{
      const input=JSON.parse(JSON.parse(line).message.content.split('\\n').at(-1))
      const offset=input.transcript.at(-1).offset
      const result=JSON.stringify({action:'answer',reason:'Synthetic reply',evidence:[offset,offset]})
      console.log(JSON.stringify({type:'result',result}))
    })
    process.stderr.write('ready')
  `
  ])
  const ready = once(child.stderr, 'data')
  const session = streamSession(child, () => {})
  return { session, ready }
}
it('benchmarks serial cold launches against one warm stream and the incremental loop', async () => {
  const turns = 10
  const cold: number[] = []
  const warm: number[] = []
  const launch: number[] = []
  const confirmed: number[] = []
  const signal = new AbortController().signal
  for (let i = 0; i < turns; i++) {
    const start = performance.now()
    await delay(100)
    const dispatch = performance.now()
    const { session } = synthetic()
    try {
      const result = parseListeningDecision(
        await session.run(listeningPrompt(host, context), signal)
      )
      launch.push(performance.now() - dispatch)
      cold.push(performance.now() - start)
      expect(result?.action).toBe('answer')
    } finally {
      session.close()
    }
  }
  const startup = performance.now()
  const { session, ready } = synthetic()
  await ready
  const startupMs = performance.now() - startup
  const evaluator = createEvaluator(
    store,
    undefined,
    'Stream',
    host,
    trace,
    refresh,
    async () => session
  )
  let complete = Promise.withResolvers<void>()
  let speculative = Promise.withResolvers<void>()
  const loop = createIntentLoop({
    provisional: true,
    trace,
    async evaluate(...args) {
      if (args[0].provisional) {
        speculative.resolve()
        return {
          action: 'answer',
          tip: { reason: 'Synthetic reply', draft: '' },
          evidence: [args[0].transcript.at(-1)!.offset!, args[0].transcript.at(-1)!.offset!]
        }
      }
      return evaluator.evaluate(...args)
    },
    emit(event) {
      if (event.commit) {
        complete.resolve()
      }
      if (event.stage === 'unavailable') {
        complete.reject(new Error('fixture unavailable'))
      }
    }
  })
  try {
    for (let n = 1; n <= 2 * turns; n++) {
      complete = Promise.withResolvers<void>()
      const event = {
        kind: 'utterance',
        speaker: 'remote',
        segment: n,
        revision: 2,
        text: 'Synthetic speech',
        final: true
      } as const
      if (n > turns) {
        speculative = Promise.withResolvers<void>()
        loop.hear({ ...event, revision: 1, final: false })
        await speculative.promise
        await Promise.resolve()
      }
      const start = performance.now()
      loop.hear(event)
      await complete.promise
      const times = n > turns ? confirmed : warm
      times.push(performance.now() - start)
    }
    expect(loop.offsets.evaluatedOffset).toBe(2 * turns)
    expect(trace.mock.calls.filter(([stage]) => stage === 'confirmed')).toHaveLength(turns)
    const summarize = (samples: number[]) => {
      const sorted = samples.toSorted((a, b) => a - b)
      return { median: (sorted[4]! + sorted[5]!) / 2, max: sorted.at(-1) }
    }
    if (process.env.LISTENING_BENCH) {
      console.info(
        'Synthetic timing (ms)',
        JSON.stringify({
          turns,
          startupMs,
          cold: summarize(cold),
          launch: summarize(launch),
          warm: summarize(warm),
          confirmed: summarize(confirmed)
        })
      )
    }
  } finally {
    loop.dispose()
    evaluator.dispose()
  }
}, 15000)
