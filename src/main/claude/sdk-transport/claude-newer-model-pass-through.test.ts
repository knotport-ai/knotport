import { spawn } from 'node:child_process'
import { query } from '@anthropic-ai/claude-agent-sdk'
import { describe, expect, it } from 'vitest'
import { resolveAgentSessionOptionLaunch } from '../../../shared/agent-session/options/launch/agent-session-option-launch'
import { planCommitMessageGeneration } from '../../../shared/source-control/ai/generation/commit-message-plan'
import { streamSession } from '../../speech/listening/evaluator-stream'
import { finalizeFromAgentOutput } from '../../text-generation/failures/source-control-agent-failure'
import { claudeStructuredSpawnOptions } from '../structured/launch/claude-structured-spawn-options'
import { claudeStreamJsonExitError } from './claude-stream-json-exit-error'
import { readClaudeControlResponses } from './claude-control-responses'

// What Claude Code 2.1.352 writes to stderr before it runs a model released after it.
const NOTICE = '[claude-code:unrecognized_model] {"model":"claude-opus-5-6","query_source":"sdk"}'
const NEWER_MODELS = ['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-opus-6']

/** A CLI that prints the notice on both streams around every line it writes. */
const NOISY_CLI = `
  const notice = ${JSON.stringify(NOTICE)}
  const emit = (value) => {
    process.stderr.write(notice + '\\n')
    process.stdout.write(notice + '\\n' + JSON.stringify(value) + '\\n' + notice + '\\n')
  }
  require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
    const frame = JSON.parse(line)
    if (frame.type === 'control_request') {
      const response = { subtype: 'success', request_id: frame.request_id, response: {} }
      emit({ type: 'control_response', response })
    } else if (frame.type === 'user') {
      emit({ type: 'assistant', message: { role: 'assistant', content: [] } })
      emit({ type: 'result', subtype: 'success', is_error: false, result: 'OK' })
    }
  })
`

describe('a Claude model released after the installed CLI', () => {
  it.each(NEWER_MODELS)('passes %s to every way Knotport starts Claude', (model) => {
    expect(
      claudeStructuredSpawnOptions({
        launch: { options: { extraArgs: { model: 'opus' } }, resumesTranscript: false },
        saved: { model, effort: 'xhigh' },
        effortFlag: 'supported',
        flagSettingsControl: 'supported'
      }).sdkOptions
    ).toEqual({ extraArgs: {}, model, effort: 'xhigh' })
    expect(
      resolveAgentSessionOptionLaunch('claude', { model, effort: 'xhigh' }, [], false).args
    ).toEqual(['--model', model, '--effort', 'xhigh'])
    const planned = planCommitMessageGeneration({ agentId: 'claude', model }, 'prompt')
    expect(planned.ok && planned.plan.args.join(' ')).toContain(`--model ${model}`)
  })

  it('reads a chat whose CLI prints the unrecognized-model notice between messages', async () => {
    const child = spawn(process.execPath, ['-e', NOISY_CLI])
    const session = query({
      prompt: 'hi',
      options: {
        model: 'claude-opus-5-6',
        pathToClaudeCodeExecutable: process.execPath,
        spawnClaudeCodeProcess: () => child
      }
    })
    const types: string[] = []
    for await (const message of session) {
      types.push(message.type)
    }
    expect(types).toEqual(['assistant', 'result'])
  })

  it('keeps a listening stream open across the notice', async () => {
    const session = streamSession(spawn(process.execPath, ['-e', NOISY_CLI]), () => {})
    try {
      for (const prompt of ['first', 'second']) {
        await expect(session.run(prompt, new AbortController().signal)).resolves.toBe('OK')
      }
    } finally {
      session.close()
    }
  })

  it('reads control replies around the notice', () => {
    const reply = JSON.stringify({
      type: 'control_response',
      response: { subtype: 'success', request_id: 'one', response: { models: [] } }
    })
    expect([...readClaudeControlResponses(`${NOTICE}\n${reply}\n${NOTICE}\n`)]).toEqual([
      ['one', { models: [] }]
    ])
  })

  it('never gives the notice as the reason a run failed', () => {
    const status = { code: 1, signal: null, processless: false }
    expect(claudeStreamJsonExitError(`${NOTICE}\n`, status).message).toBe(
      claudeStreamJsonExitError('', status).message
    )
    expect(claudeStreamJsonExitError(`${NOTICE}\nError: disk full\n`, status).message).toMatch(
      /: Error: disk full$/
    )
    const failed = finalizeFromAgentOutput({
      code: 1,
      stdout: 'API Error: 529 Overloaded',
      stderr: `${NOTICE}\n`,
      label: 'Claude',
      operation: 'commit-message',
      includeLocalMacDnsHint: false
    })
    expect(failed).toMatchObject({ success: false })
    expect(!failed.success && failed.error).toContain('API Error: 529 Overloaded')
    expect(!failed.success && failed.error).not.toContain('unrecognized_model')
  })
})
