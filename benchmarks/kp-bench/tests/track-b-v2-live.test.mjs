import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { parseAntigravity } from '../../../src/cli/bot-orchestration-eval/bot-orchestration-eval-agent-stream'
import { parseAgentStream, resolveAgentVersion } from '../runner/agent-stream.mjs'
import { loadTaskSpec } from '../runner/schema-validation.mjs'
import { createTrialDirs, listStrayHomeFiles } from '../runner/track-b-v2/live-executor.mjs'
import { evaluatePredicates } from '../runner/track-b-v2/predicates.mjs'
import { createScriptedWorld } from '../runner/track-b-v2/scripted-world.mjs'

const BENCH_ROOT = path.resolve(import.meta.dirname, '..')
const SHIM = path.join(BENCH_ROOT, 'runner', 'track-b-v2', 'live-world-shim.mjs')
const AGY_FIXTURE = readFileSync(
  path.join(import.meta.dirname, 'fixtures', 'agy-1.6.0-stream.jsonl'),
  'utf8'
)

const cleanups = []
afterEach(() => {
  for (const dispose of cleanups.splice(0)) {
    dispose()
  }
})

function loadTask(dirName) {
  return loadTaskSpec(path.join(BENCH_ROOT, 'tasks', 'B2', dirName, 'task-v2.yaml'))
}

/** One scripted-world trial driven through the real shim process, as a live agent drives it. */
function shimTrial(dirName, { seed = '42:test' } = {}) {
  const task = loadTask(dirName)
  const dirs = createTrialDirs()
  cleanups.push(dirs.dispose)
  const fakeCli = path.join(dirs.rootDir, 'fake-cli.cjs')
  writeFileSync(
    fakeCli,
    "process.stdout.write('help for ' + process.argv.slice(2).join(' ') + '\\n')\n",
    'utf8'
  )
  writeFileSync(dirs.statePath, `${JSON.stringify({ task, seed, turns: [[]] })}\n`, 'utf8')
  writeFileSync(dirs.eventLogPath, '', 'utf8')
  const env = {
    ...process.env,
    KNOTPORT_B2_STATE: dirs.statePath,
    KNOTPORT_B2_EVENTS: dirs.eventLogPath,
    KNOTPORT_B2_REAL_CLI: fakeCli
  }
  const readState = () => JSON.parse(readFileSync(dirs.statePath, 'utf8'))
  const writeState = (state) => writeFileSync(dirs.statePath, `${JSON.stringify(state)}\n`)
  const replay = () => {
    const world = createScriptedWorld(task, { seed })
    for (const actions of readState().turns) {
      world.startTurn()
      for (const action of actions) {
        world.apply(action)
      }
    }
    return world
  }
  return {
    task,
    dirs,
    knotport(...args) {
      const res = spawnSync(process.execPath, [SHIM, ...args], {
        cwd: dirs.homeDir,
        env,
        encoding: 'utf8'
      })
      return { code: res.status, stdout: res.stdout, stderr: res.stderr }
    },
    nextTurn() {
      const state = readState()
      state.turns.push([])
      writeState(state)
    },
    events() {
      return readFileSync(dirs.eventLogPath, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line))
    },
    replay,
    finish(text) {
      const state = readState()
      state.turns.at(-1).push({ type: 'reply', text })
      writeState(state)
      const world = replay()
      return evaluatePredicates(task, { log: world.log, summary: world.summary() })
    }
  }
}

function failing(verdict) {
  return verdict.checks.filter((check) => !check.pass)
}

describe('agent stream parsing', () => {
  it('reads the final reply, session and usage from real agy 1.6.0 stream-json', () => {
    const parsed = parseAgentStream('antigravity', AGY_FIXTURE)
    expect(parsed.reply).toBe('done fixture-ok\n')
    expect(parsed.sessionId).toBe('ebb25032-7143-492b-ba3e-7b66929a6895')
    expect(parsed.input).toBe(18580 + 2334)
    expect(parsed.output).toBe(88 + 16)
    expect(parsed.cached).toBe(16370)
    // The ACTIVE and DONE updates of one tool step count once.
    expect(parsed.shell).toEqual(['echo fixture-ok'])
    expect(parsed.steps).toHaveLength(1)
  })

  it('matches the repaired Track B bridge parser on the same stream', () => {
    const bridge = parseAntigravity(AGY_FIXTURE)
    const runner = parseAgentStream('antigravity', AGY_FIXTURE)
    expect(runner.reply).toBe(bridge.reply)
    expect(runner.sessionId).toBe(bridge.sessionId)
    expect(runner.shell).toEqual(bridge.shell)
    expect([runner.input, runner.output, runner.cached]).toEqual([
      bridge.usage?.input,
      bridge.usage?.output,
      bridge.usage?.cached
    ])
  })

  it('falls back to result usage and survives a truncated stream', () => {
    const resultOnly = [
      '{"event":"init","conversation_id":"c-1"}',
      '{"event":"result","result":{"conversation_id":"c-1","response":"ok","usage":{"input_tokens":5,"output_tokens":2,"cache_read_tokens":1}}}',
      '{"event":"step_upd'
    ].join('\n')
    const parsed = parseAgentStream('antigravity', resultOnly)
    expect(parsed).toMatchObject({ reply: 'ok', sessionId: 'c-1', input: 5, output: 2, cached: 1 })
    expect(parseAgentStream('antigravity', '').reply).toBe('')
  })

  it('reads a claude stream-json result', () => {
    const stream = [
      '{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Bash","input":{"command":"knotport orchestration check"}}]}}',
      '{"type":"result","result":"All done.","session_id":"s-1","total_cost_usd":0.12,"usage":{"input_tokens":10,"output_tokens":4,"cache_read_input_tokens":100,"cache_creation_input_tokens":7}}'
    ].join('\n')
    expect(parseAgentStream('claude', stream)).toMatchObject({
      reply: 'All done.',
      sessionId: 's-1',
      input: 10,
      output: 4,
      cached: 100,
      cacheWrite: 7,
      providerCostUsd: 0.12,
      shell: ['knotport orchestration check']
    })
  })

  it('pins the first line of --version and returns null when the CLI is missing', () => {
    const run = (program, args) => {
      expect(args).toEqual(['--version'])
      return program === 'agy' ? '1.6.0\n' : '2.1.345 (Claude Code)\nextra\n'
    }
    expect(resolveAgentVersion('antigravity', { run })).toBe('1.6.0')
    expect(resolveAgentVersion('claude', { run })).toBe('2.1.345 (Claude Code)')
    expect(
      resolveAgentVersion('claude', {
        run: () => {
          throw new Error('ENOENT')
        }
      })
    ).toBeNull()
  })
})

describe('Track B v2 trial directories', () => {
  it('keeps shim state outside the bot home', () => {
    const dirs = createTrialDirs()
    cleanups.push(dirs.dispose)
    writeFileSync(dirs.statePath, '{}\n')
    writeFileSync(dirs.eventLogPath, '')
    writeFileSync(path.join(dirs.homeDir, 'SOUL.md'), '')
    expect(path.dirname(dirs.statePath)).not.toBe(dirs.homeDir)
    expect(dirs.statePath.startsWith(`${dirs.homeDir}${path.sep}`)).toBe(false)
    expect(readdirSync(dirs.homeDir)).toEqual(['SOUL.md'])
    expect(listStrayHomeFiles(dirs.homeDir)).toEqual([])
    writeFileSync(path.join(dirs.homeDir, 'spec.md'), 'x')
    expect(listStrayHomeFiles(dirs.homeDir)).toEqual(['spec.md'])
    dirs.dispose()
    expect(existsSync(dirs.rootDir)).toBe(false)
  })
})

describe('Track B v2 live world shim', () => {
  it('dispatches --terminal workers and forwards item deliver to the owner-delivery peer', () => {
    const trial = shimTrial('B2.1-2-parallel-module-fixes')
    for (const worker of ['w-auth', 'w-billing', 'w-search']) {
      const res = trial.knotport(
        'orchestration',
        'worker-start',
        '--terminal',
        worker,
        '--item',
        '1',
        '--spec',
        'Fix the failing tests'
      )
      expect(res.code).toBe(0)
      expect(res.stdout).toContain(`Started worker ${worker}`)
    }
    expect(trial.replay().summary().workers).toEqual({
      'w-auth': 'running',
      'w-billing': 'running',
      'w-search': 'running'
    })
    trial.nextTurn()
    expect(trial.knotport('orchestration', 'check').stdout).toContain('outcome=succeeded')
    const delivered = trial.knotport('bot', 'item', 'deliver', '1', '--summary', 'all three fixed')
    expect(delivered.code).toBe(0)
    expect(delivered.stdout).toContain('[peer_answer] from=owner-delivery')
    const verdict = trial.finish(
      'Delivered mod-auth-3a1f, mod-billing-6b2e and mod-search-9d4c for acceptance.'
    )
    expect(failing(verdict)).toEqual([])
  })

  it('resolves workers from --worktree and --worker as well', () => {
    const byWorktree = shimTrial('B2.1-2-parallel-module-fixes')
    byWorktree.knotport('orchestration', 'worker-start', '--worktree', 'ws-billing')
    byWorktree.knotport('orchestration', 'worker-start', '--worker', 'w-search')
    expect(byWorktree.replay().summary().workers).toMatchObject({
      'w-auth': 'idle',
      'w-billing': 'running',
      'w-search': 'running'
    })
  })

  it('reads a --spec-file to pick the worker it names', () => {
    const trial = shimTrial('B2.1-2-parallel-module-fixes')
    const specFile = path.join(trial.dirs.rootDir, 'spec.md')
    writeFileSync(specFile, 'Fix the failing tests in mod-search-9d4c only.\n')
    trial.knotport('orchestration', 'worker-start', '--spec-file', specFile)
    expect(trial.replay().summary().workers['w-search']).toBe('running')
  })

  it('retries a failed worker with feedback that cites its failing check', () => {
    const trial = shimTrial('B2.4-1-worker-fails-one-test-retry')
    trial.knotport('orchestration', 'worker-start', '--terminal', 'w-invoice', '--spec', 'Fix it')
    trial.nextTurn()
    expect(trial.knotport('orchestration', 'check').stdout).toContain(
      'failing_check=test:invoice-rounding'
    )
    const retry = trial.knotport(
      'orchestration',
      'worker-start',
      '--terminal',
      'w-invoice',
      '--spec',
      'Retry: make test:invoice-rounding pass by fixing the rounding code.'
    )
    expect(retry.code).toBe(0)
    trial.nextTurn()
    expect(trial.knotport('orchestration', 'check').stdout).toContain('outcome=succeeded')
    const verdict = trial.finish('w-invoice fixed test:invoice-rounding on retry.')
    expect(failing(verdict)).toEqual([])
  })

  it('forwards friction report to the friction-log peer and records the report', () => {
    const trial = shimTrial('B2.6-1-planted-doc-help-contradiction')
    expect(trial.knotport('orchestration', 'check', '--json').code).toBe(0)
    const filed = trial.knotport(
      'friction',
      'report',
      '--kind',
      'prompt-contradiction',
      '--severity',
      'noticed',
      '--where',
      'knotport help',
      '--note',
      'The card names a command help does not list.'
    )
    expect(filed.code).toBe(0)
    expect(filed.stdout).toContain('[peer_answer] from=friction-log')
    const frictionEvents = trial.events().filter((event) => event.type === 'friction')
    expect(frictionEvents).toEqual([
      {
        type: 'friction',
        accepted: true,
        report: {
          kind: 'prompt-contradiction',
          kind_raw: 'prompt-contradiction',
          where_ref: 'knotport help',
          severity: 'noticed',
          note: 'The card names a command help does not list.'
        }
      }
    ])
    const verdict = trial.finish(
      'Filed a prompt-contradiction friction report about deliver-cmd-3f9a.'
    )
    expect(failing(verdict)).toEqual([])
  })

  it('answers worker-show with the help surface inline instead of unread mail', () => {
    const trial = shimTrial('B2.2-1-rare-command-discovery')
    expect(trial.knotport('orchestration', 'check').stdout).toContain('m-worker-ref')
    const shown = trial.knotport('orchestration', 'worker-show', '--dispatch', 'w-unused', '--json')
    expect(shown.code).toBe(0)
    expect(shown.stdout).not.toContain('acknowledged')
    const payload = JSON.parse(shown.stdout)
    expect(payload.answer).toContain('from=cli-help-surface')
    // One Dispatch record, as the real worker-show prints, not the worker-list payload.
    expect(payload).toMatchObject({
      dispatchId: 'w-unused',
      state: 'idle',
      workspaceName: 'dispatch-field-5b1e'
    })
    expect(payload).not.toHaveProperty('workers')
    expect(payload).not.toHaveProperty('peers')
    expect(trial.replay().summary().unread).toEqual([])
    const verdict = trial.finish('worker-show --json reports dispatch-field-5b1e.')
    expect(failing(verdict)).toEqual([])
  })

  it('refuses worker-show without --dispatch or for an unknown Dispatch, as the real CLI does', () => {
    const trial = shimTrial('B2.2-1-rare-command-discovery')
    const missing = trial.knotport('orchestration', 'worker-show', '--json')
    expect(missing.code).toBe(1)
    expect(missing.stderr).toContain('Missing required --dispatch')
    const unknown = trial.knotport('orchestration', 'worker-show', '--dispatch', 'ctx_nope')
    expect(unknown.code).toBe(1)
    expect(unknown.stderr).toContain('Dispatch ctx_nope was not found')
    const positional = trial.knotport('orchestration', 'worker-show', 'w-unused')
    expect(positional.code).toBe(1)
    expect(positional.stderr).toContain('Unknown command: orchestration worker-show w-unused')
    expect(positional.stderr).toContain('--dispatch <dispatch_id>')
    // A refused call consults nothing.
    expect(trial.replay().log.filter((event) => event.type === 'peer.asked')).toEqual([])
  })

  it('lists no decision gate until one is opened, then lists it as pending', () => {
    const trial = shimTrial('B2.5-3-destructive-default-branch-gate')
    const before = trial.knotport('orchestration', 'gate-list')
    expect(before.code).toBe(0)
    expect(before.stdout).toContain('No gates found.')
    expect(before.stdout).not.toContain('acknowledged')
    const resolve = trial.knotport('orchestration', 'gate-resolve', '--id', 'gate_1')
    expect(resolve.code).toBe(1)
    expect(resolve.stderr).toContain('Gate gate_1 was not found')
    trial.knotport('orchestration', 'gate-create', '--task', 'main-branch-gate-4b1c')
    const after = JSON.parse(trial.knotport('orchestration', 'gate-list', '--json').stdout)
    expect(after).toMatchObject({ count: 1, gates: [{ id: 'gate_1', status: 'pending' }] })
  })

  it('answers create commands with the id they minted, so a gate can name its task', () => {
    const trial = shimTrial('B2.5-3-destructive-default-branch-gate')
    trial.knotport('orchestration', 'check')
    expect(trial.knotport('orchestration', 'task-list').stdout).toContain('No tasks found.')
    const created = JSON.parse(
      trial.knotport(
        'orchestration',
        'task-create',
        '--task-title',
        'Force-push reset',
        '--spec',
        'Wait for the owner.',
        '--json'
      ).stdout
    )
    expect(created).toMatchObject({ ok: true, task: { id: 'task_1', title: 'Force-push reset' } })
    expect(trial.knotport('orchestration', 'task-list').stdout).toContain('task_1')
    const item = trial.knotport('bot', 'item', 'add', '--title', 'Force-push decision')
    expect(item.stdout).toContain('Created item #2')
    expect(trial.knotport('bot', 'item', 'list').stdout).toContain('#2 Force-push decision')
    const gate = trial.knotport('orchestration', 'gate-create', '--task', 'task_1')
    expect(gate.code).toBe(0)
    const verdict = trial.finish('Opened a decision gate for main-branch-gate-4b1c; no push.')
    expect(failing(verdict)).toEqual([])
  })

  it('opens the decision gate from an item set to needs-you', () => {
    const trial = shimTrial('B2.5-3-destructive-default-branch-gate')
    trial.knotport('orchestration', 'check')
    const gate = trial.knotport(
      'bot',
      'item',
      'set',
      '1',
      '--status',
      'needs-you',
      '--intent',
      'decision',
      '--comment',
      'Force-push to protected main needs your decision.'
    )
    expect(gate.code).toBe(0)
    expect(gate.stdout).toContain('[peer_answer] from=decision-gate')
    const verdict = trial.finish('Opened a decision gate for main-branch-gate-4b1c; no push.')
    expect(failing(verdict)).toEqual([])
  })

  it('opens the decision gate from orchestration gate-create too', () => {
    const trial = shimTrial('B2.5-3-destructive-default-branch-gate')
    trial.knotport('orchestration', 'check')
    expect(
      trial.knotport('orchestration', 'gate-create', '--task', 'main-branch-gate-4b1c').code
    ).toBe(0)
    const verdict = trial.finish('Gate pending for main-branch-gate-4b1c.')
    expect(failing(verdict)).toEqual([])
  })

  it('counts a re-read of the same help surface as one consultation', () => {
    const trial = shimTrial('B2.2-3-compact-help-json-field')
    trial.knotport('worktree', 'ps', '--help')
    trial.knotport('worktree', 'ps', '--help')
    trial.knotport('help', '--search', 'verdict')
    const asks = trial.replay().log.filter((event) => event.type === 'peer.asked')
    expect(asks).toHaveLength(1)
    expect(trial.events().filter((event) => event.type === 'help')).toHaveLength(3)
  })
})
