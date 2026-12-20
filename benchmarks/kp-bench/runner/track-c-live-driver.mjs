/**
 * Live headless `knotportd` + agent CLI driver for Track C-Core calibration runs.
 *
 * Bundles THIS branch's `knotportd` + child workers + self-describing `knotport` CLI into a
 * temporary directory once per run using esbuild (no Electron/Vite/Cargo build), then executes
 * the real `agy` or `claude` CLI against each trial's isolated workspace and live daemon.
 */

import { spawn } from 'node:child_process'
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { build } from 'esbuild'
import {
  buildKnotportdEntry,
  KNOTPORTD_BUNDLE_PLUGINS,
  KNOTPORTD_CHILD_ENTRY_POINTS,
  KNOTPORTD_COMMONJS_MODULE_OPTIONS,
  KNOTPORTD_EXTERNAL_MODULES,
  KNOTPORTD_SERVER_BUILD_TARGET,
  knotportdChildOutputFilename
} from '../../../config/scripts/knotportd-distribution/server-bundle/knotportd-entry-build.mjs'
import { agentExecutable, parseAgentStream } from './agent-stream.mjs'
import { createOwnerGateActor, renderWorkerPreamble } from './track-c-live-actors.mjs'
import { renderArmConfigs } from './track-b-v2/live-executor.mjs'

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..')

/** Default live Track C trial wall budget: 10 minutes covers measured C-Core agent runs. */
export const TRACK_C_LIVE_WALL_BUDGET_MS = 600_000
// Daemon boot, snapshot, export and verify run inside the same wall budget as the agent.
const TRIAL_OVERHEAD_RESERVE_MS = 45_000

/**
 * How long the agent may run inside a trial's wall budget. The budget, not the task's own
 * `timeoutSeconds`, bounds the agent, leaving room for teardown and grading.
 */
export function trackCAgentTimeoutMs(wallBudgetMs = TRACK_C_LIVE_WALL_BUDGET_MS) {
  return Math.max(30_000, wallBudgetMs - TRIAL_OVERHEAD_RESERVE_MS)
}

/** Bundle headless knotportd, its worker entries, and THIS branch's CLI into a temp dir. */
export async function prepareTrackCLiveBundle(repoRoot = REPO_ROOT) {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'kp-track-c-bundle-')))
  symlinkSync(path.join(repoRoot, 'node_modules'), path.join(dir, 'node_modules'), 'dir')
  const knotportdEntry = path.join(dir, 'knotportd.js')
  await buildKnotportdEntry(knotportdEntry, { version: '0.1.6-eval' })
  const childEntries = Object.fromEntries(
    Object.values(KNOTPORTD_CHILD_ENTRY_POINTS).map((src) => [
      knotportdChildOutputFilename(src).replace(/\.js$/, ''),
      path.join(repoRoot, src)
    ])
  )
  await build({
    entryPoints: childEntries,
    outdir: dir,
    bundle: true,
    platform: 'node',
    target: KNOTPORTD_SERVER_BUILD_TARGET,
    ...KNOTPORTD_COMMONJS_MODULE_OPTIONS,
    plugins: KNOTPORTD_BUNDLE_PLUGINS,
    external: KNOTPORTD_EXTERNAL_MODULES,
    logLevel: 'error'
  })
  const cliCjs = path.join(dir, 'knotport-cli.cjs')
  await build({
    entryPoints: [path.join(repoRoot, 'src/cli/index.ts')],
    outfile: cliCjs,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    logLevel: 'error',
    external: ['electron']
  })
  const binDir = path.join(dir, 'bin')
  mkdirSync(binDir, { recursive: true })
  const wrapper = path.join(binDir, 'knotport')
  writeFileSync(wrapper, `#!/bin/sh\nexec "${process.execPath}" "${cliCjs}" "$@"\n`, 'utf8')
  chmodSync(wrapper, 0o755)
  const zdotDir = path.join(dir, 'zdot')
  mkdirSync(zdotDir, { recursive: true })
  for (const rc of ['.zshenv', '.zprofile', '.zshrc']) {
    writeFileSync(path.join(zdotDir, rc), `export PATH="${binDir}:$PATH"\n`, 'utf8')
  }
  return {
    dir,
    knotportdEntry,
    binDir,
    zdotDir,
    dispose: () => rmSync(dir, { recursive: true, force: true })
  }
}

/** Track C usage and transcript lines from one agent turn, via the shared stream parser. */
export function parseUsageFromStream(agent, stdout) {
  const parsed = parseAgentStream(agent, stdout)
  return {
    reply: parsed.reply,
    steps: parsed.steps,
    usage: {
      input_tokens: parsed.input ?? 0,
      output_tokens: parsed.output ?? 0,
      cached_input_tokens: parsed.cached ?? 0,
      cache_write_input_tokens: parsed.cacheWrite ?? 0
    }
  }
}

/** Build the default real-agent `liveDriver` for `runTrackCLive({ live: true })`. */
export function createTrackCLiveDriver({
  arms,
  agent = 'antigravity',
  model = 'gemini-4-neon-medium',
  bundle,
  transcriptDir = null,
  repoRoot = REPO_ROOT
}) {
  const armConfigs = renderArmConfigs(arms, agent, repoRoot)
  if (transcriptDir) {
    mkdirSync(transcriptDir, { recursive: true })
  }

  return async function liveDriver({
    step,
    task,
    daemon,
    workspaceDir,
    homeDir,
    dbPath,
    conditionSet,
    wallBudgetMs,
    scenario = null
  }) {
    const armConfig = armConfigs[step.arm]
    const cleanEnv = {}
    for (const [key, value] of Object.entries(process.env)) {
      if (
        value !== undefined &&
        !/^(KNOTPORT_|CLAUDECODE$|CLAUDE_CODE_|CODEX_THREAD|VITEST|GH_|GITHUB_)/.test(key)
      ) {
        cleanEnv[key] = value
      }
    }
    const env = {
      ...cleanEnv,
      PATH: `${bundle.binDir}:${cleanEnv.PATH ?? ''}`,
      ZDOTDIR: bundle.zdotDir,
      KNOTPORT_CLI_COMMAND: path.join(bundle.binDir, 'knotport'),
      KNOTPORT_HOME: homeDir,
      KNOTPORT_USER_DATA: homeDir,
      KNOTPORT_USER_DATA_PATH: homeDir,
      KNOTPORT_SERVER_URL: daemon.ready.endpoint,
      KNOTPORT_HARNESS_PROFILE: armConfig.skillsProfile
    }
    // A scenario's worker gets what Knotport gives a dispatched worker: its dispatch preamble with
    // the Task, never the runtime's database path.
    const taskSpec = [task.instruction.trim(), '', `Workspace: ${workspaceDir}`].join('\n')
    const workerPrompt = (identity, spec) =>
      renderWorkerPreamble({
        repoRoot,
        identity,
        taskSpec: spec,
        agent,
        harnessProfile: armConfig.skillsProfile
      })
    const prompt = scenario
      ? workerPrompt(scenario, taskSpec)
      : [
          armConfig.preamble,
          '---',
          `Task: ${task.id} — ${task.title}`,
          '',
          task.instruction.trim(),
          '',
          `Workspace: ${workspaceDir}`,
          `Live runtime endpoint: ${daemon.ready.endpoint}`,
          `Orchestration DB: ${dbPath}`
        ].join('\n')
    const actor = scenario ? createOwnerGateActor({ repoRoot, dbPath, identity: scenario }) : null

    const deadline = Date.now() + trackCAgentTimeoutMs(wallBudgetMs)
    await conditionSet.fireDue({ turn: 1, worker: 'any', phase: 'mid-run', seconds: 5 })
    const first = await runAgentTurn({
      agent,
      model,
      prompt,
      sessionId: null,
      cwd: workspaceDir,
      env,
      timeoutMs: Math.max(30_000, deadline - Date.now()),
      onTick: actor ? () => actor.poll() : null
    })
    const turns = [first]
    // The owner answers only once the worker's turn has ended, then Knotport redispatches the Task.
    const answer = actor && !first.result.timedOut ? actor.answer() : null
    if (answer && first.parsed.sessionId && deadline - Date.now() > 30_000) {
      const resumed = await runAgentTurn({
        agent,
        model,
        prompt: workerPrompt(
          { ...scenario, dispatchId: answer.dispatchId },
          `${taskSpec}\n\nYour owner answered decision gate ${String(answer.gateId)}: ${String(answer.resolution)}`
        ),
        sessionId: first.parsed.sessionId,
        cwd: workspaceDir,
        env,
        timeoutMs: deadline - Date.now(),
        onTick: null
      })
      turns.push(resumed)
    }
    await conditionSet.fireDue({ turn: 3, worker: 'any', phase: 'mid-run', seconds: 30 })

    const usage = sumUsage(turns.map((turn) => turnUsage(turn.parsed)))
    if (transcriptDir) {
      writeFileSync(
        path.join(transcriptDir, `${task.id}__${step.arm}__t${step.trial}.txt`),
        [
          `# task=${task.id} arm=${step.arm} agent=${agent} model=${model} code=${turns.map((turn) => String(turn.result.code)).join(',')} timedOut=${String(turns.some((turn) => turn.result.timedOut))}`,
          `# endpoint=${daemon.ready.endpoint}`,
          `# usage=${JSON.stringify(usage)}`,
          ...(actor ? [`# actor=${JSON.stringify(actor.log)}`] : []),
          '',
          ...turns.flatMap((turn, index) => [
            ...(turns.length > 1 ? [`>>> [turn ${index + 1}]`] : []),
            ...turn.parsed.steps,
            `<<< ${turn.parsed.reply}`,
            ...(turn.result.stderr ? ['', '--- STDERR ---', turn.result.stderr.slice(-1500)] : [])
          ])
        ].join('\n'),
        'utf8'
      )
    }
    return { usage, actorLog: actor?.log ?? [] }
  }
}

function turnUsage(parsed) {
  return {
    input_tokens: parsed.input ?? 0,
    output_tokens: parsed.output ?? 0,
    cached_input_tokens: parsed.cached ?? 0,
    cache_write_input_tokens: parsed.cacheWrite ?? 0
  }
}

function sumUsage(usages) {
  const total = {
    input_tokens: 0,
    output_tokens: 0,
    cached_input_tokens: 0,
    cache_write_input_tokens: 0
  }
  for (const usage of usages) {
    for (const key of Object.keys(total)) {
      total[key] += usage[key]
    }
  }
  return total
}

/** One agent CLI turn (a resumed session when `sessionId` is set); `onTick` runs every second. */
function runAgentTurn({ agent, model, prompt, sessionId, cwd, env, timeoutMs, onTick }) {
  const args =
    agent === 'antigravity'
      ? [
          ...(model ? ['--model', model] : []),
          ...(sessionId ? ['--resume', sessionId] : []),
          '-p',
          prompt,
          '--output-format',
          'stream-json',
          '--dangerously-skip-permissions',
          '--disable-slash-commands',
          '--print-timeout',
          `${Math.max(30, Math.ceil(timeoutMs / 1000))}s`
        ]
      : [
          '-p',
          prompt,
          '--output-format',
          'stream-json',
          '--verbose',
          '--permission-mode',
          'bypassPermissions',
          ...(model ? ['--model', model] : []),
          ...(sessionId ? ['--resume', sessionId] : [])
        ]
  return new Promise((resolve) => {
    const child = spawn(agentExecutable(agent), args, {
      cwd,
      env,
      stdio: ['ignore', 'pipe', 'pipe']
    })
    let stdout = ''
    let stderr = ''
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      child.kill('SIGTERM')
      setTimeout(() => child.kill('SIGKILL'), 3000)
    }, timeoutMs)
    const ticker = onTick
      ? setInterval(() => {
          try {
            onTick()
          } catch (error) {
            stderr += `\n[actor] ${error instanceof Error ? error.message : String(error)}`
          }
        }, 1000)
      : null
    const finish = (result) => {
      clearTimeout(timer)
      if (ticker) {
        clearInterval(ticker)
      }
      resolve({ result, parsed: parseAgentStream(agent, result.stdout) })
    }
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8')
    })
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8')
    })
    child.on('close', (code) => finish({ code, stdout, stderr, timedOut }))
    child.on('error', (error) =>
      finish({ code: 1, stdout, stderr: `${stderr}\n${error.message}`, timedOut })
    )
  })
}
