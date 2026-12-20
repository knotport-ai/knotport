import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { getOptionalMouseButtonFlag } from '../arguments/flags'
import { runCliMain } from '../cli-main'
import { commandErrorFacts } from '../discovery/command-error-facts'
import { RuntimeClientError, RuntimeRpcFailureError } from '../runtime/connection/types'
import { COMMAND_SPECS } from '../specs'
import { reportCliError } from './cli-error'
import { suppressExperimentalWarnings } from './node-warning-filter'

let stdout: string[]
let stderr: string[]

beforeEach(() => {
  stdout = []
  stderr = []
  vi.spyOn(console, 'log').mockImplementation((line: string) => {
    stdout.push(line)
  })
  vi.spyOn(console, 'error').mockImplementation((line: string) => {
    stderr.push(line)
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  process.exitCode = undefined
})

function envelope(): { ok: boolean; error: Record<string, unknown> } {
  return JSON.parse(stdout.join('\n'))
}

function expectEnvelopeShape(value: { ok: boolean; error: Record<string, unknown> }): void {
  expect(value.ok).toBe(false)
  expect(typeof value.error.code).toBe('string')
  expect(typeof value.error.message).toBe('string')
  const steps = value.error.nextSteps
  expect(Array.isArray(steps) && steps.every((step) => typeof step === 'string')).toBe(true)
  if ('validValues' in value.error) {
    const valid = value.error.validValues
    expect(Array.isArray(valid) && valid.every((entry) => typeof entry === 'string')).toBe(true)
  }
}

describe('actionable CLI errors', () => {
  it('suggests bot item deliver for bot item delivr and exits non-zero', async () => {
    await runCliMain(['bot', 'item', 'delivr', '--json'], process.cwd())
    expect(process.exitCode).toBe(1)
    const value = envelope()
    expectEnvelopeShape(value)
    expect(value.error.code).toBe('invalid_argument')
    expect(value.error.message).toBe('Unknown command: bot item delivr')
    expect(value.error.nextSteps).toEqual(
      expect.arrayContaining([expect.stringMatching(/Did you mean: \S+ bot item deliver/)])
    )

    stdout = []
    process.exitCode = undefined
    await runCliMain(['bot', 'item', 'delivr'], process.cwd())
    expect(process.exitCode).toBe(1)
    expect(stderr.join('\n')).toMatch(/Next step: Did you mean: \S+ bot item deliver/)
  })

  it('adds the usage line for a bad argument, and a friction step for bots and workers', () => {
    const error = new RuntimeClientError('invalid_argument', 'Missing required --summary')
    const path = ['bot', 'item', 'deliver']
    reportCliError(error, true, {
      commandPath: path,
      ...commandErrorFacts(COMMAND_SPECS, path, 'bot')
    })
    const forBot = envelope()
    expectEnvelopeShape(forBot)
    expect(forBot.error.nextSteps).toEqual([
      expect.stringMatching(/^Usage: knotport bot item deliver <id> --summary <text>/),
      expect.stringMatching(/friction report --where '\S+ bot item deliver' --note/)
    ])

    stdout = []
    const operatorPath = ['terminal', 'read']
    reportCliError(error, true, {
      commandPath: operatorPath,
      ...commandErrorFacts(COMMAND_SPECS, operatorPath, 'operator')
    })
    const forOperator = envelope()
    expect(forOperator.error.nextSteps).toHaveLength(1)
    expect(forOperator.error.nextSteps).not.toEqual(
      expect.arrayContaining([expect.stringContaining('friction report')])
    )

    reportCliError(error, false, {
      commandPath: path,
      ...commandErrorFacts(COMMAND_SPECS, path, 'worker')
    })
    expect(stderr.join('\n')).toMatch(/^Missing required --summary\nNext step: Usage: /)
  })

  it('names the nearest commands when the host lacks a method', () => {
    const path = ['bot', 'item', 'deliver']
    const error = new RuntimeClientError(
      'unsupported',
      'bots.items.deliver is not available on this host.'
    )
    reportCliError(error, true, {
      commandPath: path,
      ...commandErrorFacts(COMMAND_SPECS, path, 'bot')
    })
    const value = envelope()
    expectEnvelopeShape(value)
    expect(value.error.nextSteps).toEqual([
      expect.stringMatching(/^This host lacks it; nearby commands: \S+ bot item \S+/),
      expect.stringContaining('friction report')
    ])
    stdout = []
    const missing = new RuntimeRpcFailureError({
      id: 'call',
      ok: false,
      error: { code: 'method_not_found', message: 'Unknown method: bots.items.deliver' },
      _meta: { runtimeId: 'runtime-1' }
    })
    reportCliError(missing, true, {
      commandPath: path,
      ...commandErrorFacts(COMMAND_SPECS, path, 'bot')
    })
    expect(envelope().error.nextSteps).toHaveLength(2)
  })

  it('lists validValues for a flag outside its set', () => {
    let thrown: unknown
    try {
      getOptionalMouseButtonFlag(new Map([['button', 'center']]), 'button')
    } catch (error) {
      thrown = error
    }
    reportCliError(thrown, true, { commandPath: ['mouse', 'click'] })
    const value = envelope()
    expectEnvelopeShape(value)
    expect(value.error.validValues).toEqual(['left', 'right', 'middle', 'back', 'forward'])
  })

  it('never prints a redacted secret, and keeps the concise orchestration shape', () => {
    const secret = 'launch-token-value-123'
    const local = new RuntimeClientError('invalid_argument', 'Refused', {
      launchToken: secret,
      nextSteps: ['Retry with a fresh terminal']
    })
    const remote = new RuntimeRpcFailureError({
      id: 'call',
      ok: false,
      error: { code: 'unsupported', message: 'No', data: { attachmentId: secret } },
      _meta: { runtimeId: 'runtime-1' }
    })
    for (const error of [local, remote]) {
      reportCliError(error, true, { commandPath: ['orchestration', 'send'], callerRole: 'bot' })
      reportCliError(error, false, { commandPath: ['orchestration', 'send'], callerRole: 'bot' })
    }
    expect([...stdout, ...stderr].join('\n')).not.toContain(secret)

    stdout = []
    reportCliError(local, true, {
      commandPath: ['orchestration', 'send'],
      conciseOrchestration: true,
      callerRole: 'operator'
    })
    const concise = envelope()
    expect(Object.keys(concise)).toEqual(['ok', 'error'])
    expectEnvelopeShape(concise)
    expect(concise.error.nextSteps).toEqual(['Retry with a fresh terminal'])
  })
})

describe('Node warning filter', () => {
  it('drops ExperimentalWarning and passes every other warning to the original printer', () => {
    const target = new EventEmitter()
    const printed: string[] = []
    target.on('warning', (warning: Error) => printed.push(warning.name))
    suppressExperimentalWarnings(target)
    suppressExperimentalWarnings(target)
    const experimental = Object.assign(new Error('SQLite is an experimental feature'), {
      name: 'ExperimentalWarning'
    })
    const deprecation = Object.assign(new Error('old API'), { name: 'DeprecationWarning' })
    target.emit('warning', experimental)
    target.emit('warning', deprecation)
    expect(printed).toEqual(['DeprecationWarning'])
  })
})
