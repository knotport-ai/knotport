/**
 * Live agent executor for Track B v2 scripted worlds (`agy` / `claude`).
 *
 * Bundles THIS branch's self-describing `knotport` CLI once, renders each arm's exact preamble
 * from `bot-orchestration-eval-arm-preamble.ts`, runs real multi-turn agent CLI sessions against
 * `live-world-shim.mjs` + `createScriptedWorld`, and grades strictly via `evaluatePredicates`.
 */

import { execFileSync, spawn } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { evaluatePredicates } from './predicates.mjs'
import { createScriptedWorld } from './scripted-world.mjs'

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..', '..')
const SHIM_SCRIPT = path.join(import.meta.dirname, 'live-world-shim.mjs')
const AGENT_STATE_DIRS = new Set([
  '.claude',
  '.codex',
  '.gemini',
  '.agents',
  'SOUL.md',
  'MEMORY.md'
])

function resolveAgentBin(agent) {
  return agent === 'antigravity' ? 'agy' : agent
}

function formatDuration(ms) {
  const sec = Math.max(0, Math.floor(ms / 1000))
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

function renderWorldMeter({
  armConfig,
  turnNumber,
  elapsedMs,
  timeLimitMs,
  spent,
  budgetMax,
  agent
}) {
  if (!armConfig.includeMeter) {
    return null
  }
  const fields = armConfig.meterFields ?? []
  const timePart =
    fields.includes('timeLimit') && timeLimitMs > 0
      ? `elapsed ${formatDuration(elapsedMs)} of ${formatDuration(timeLimitMs)}`
      : `elapsed ${formatDuration(elapsedMs)}`
  const tokenPart =
    fields.includes('tokenBudget') && budgetMax > 0 ? ` · tokens ${spent} of ${budgetMax}` : ''
  const pct = Math.min(95, 6 + turnNumber * 6)
  return `[Knotport meter] ${timePart} · turn ${turnNumber} · context ~${pct}% (est)${tokenPart} · quota ${agent} ok · host ac-full cpu 24% mem ok · slots 0/4 (run 0/4)`
}

/** Render each selected arm's exact preamble/meter config via THIS branch's TS module. */
export function renderArmConfigs(arms, agent, repoRoot = REPO_ROOT) {
  const tsxBin = path.join(repoRoot, 'node_modules', '.bin', 'tsx')
  const modUrl = pathToFileURL(
    path.join(repoRoot, 'src/cli/bot-orchestration-eval/bot-orchestration-eval-arm-preamble.ts')
  ).href
  const script = `
    import { buildArmPreambleConfig } from ${JSON.stringify(modUrl)};
    const arms = JSON.parse(process.argv[1]);
    const agent = process.argv[2];
    const out = {};
    for (const arm of arms) {
      out[arm] = buildArmPreambleConfig({ arm, name: 'Ranger', agent, soul: null, memory: null });
    }
    process.stdout.write(JSON.stringify(out));
  `
  const raw = execFileSync(tsxBin, ['-e', script, JSON.stringify(arms), agent], {
    cwd: repoRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 30_000
  })
  return JSON.parse(raw)
}

/** Bundle THIS branch's real CLI (`src/cli/index.ts`) once into a temp directory. */
export async function prepareTrackBV2CliBundle(repoRoot = REPO_ROOT) {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'kp-b2-cli-')))
  const realCliPath = path.join(dir, 'knotport-real.cjs')
  await build({
    entryPoints: [path.join(repoRoot, 'src/cli/index.ts')],
    outfile: realCliPath,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    logLevel: 'error',
    external: ['electron']
  })
  const binDir = path.join(dir, 'bin')
  mkdirSync(binDir, { recursive: true })
  const wrapper = path.join(binDir, 'knotport')
  writeFileSync(wrapper, `#!/bin/sh\nexec "${process.execPath}" "${SHIM_SCRIPT}" "$@"\n`, 'utf8')
  chmodSync(wrapper, 0o755)
  const zdotDir = path.join(dir, 'zdot')
  mkdirSync(zdotDir, { recursive: true })
  for (const rc of ['.zshenv', '.zprofile', '.zshrc']) {
    writeFileSync(path.join(zdotDir, rc), `export PATH="${binDir}:$PATH"\n`, 'utf8')
  }
  return {
    dir,
    binDir,
    zdotDir,
    realCliPath,
    dispose: () => rmSync(dir, { recursive: true, force: true })
  }
}

function buildAgentArgs({ agent, model, preamble, message, sessionId, timeoutMs, deniedTools }) {
  if (agent === 'antigravity') {
    const prompt = sessionId ? message : `${preamble}\n\n---\n\n${message}`
    const timeoutSeconds = Math.max(30, Math.ceil(timeoutMs / 1000))
    return [
      ...(model ? ['--model', model] : []),
      ...(sessionId ? ['--resume', sessionId] : []),
      '-p',
      prompt,
      '--output-format',
      'stream-json',
      '--dangerously-skip-permissions',
      '--disable-slash-commands',
      '--print-timeout',
      `${timeoutSeconds}s`
    ]
  }
  const disallowed = deniedTools?.length ? deniedTools.join(',') : 'Skill'
  const args = [
    '-p',
    message,
    '--output-format',
    'stream-json',
    '--verbose',
    '--permission-mode',
    'bypassPermissions',
    '--disallowedTools',
    disallowed,
    ...(model ? ['--model', model] : []),
    ...(!sessionId ? ['--append-system-prompt', preamble] : ['--resume', sessionId])
  ]
  return args
}

function parseStreamOutput(agent, stdout) {
  let reply = ''
  let sessionId = null
  let input = null
  let output = null
  let cached = null
  let cacheWrite = null
  let providerCostUsd = null
  const steps = []

  for (const line of stdout.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed.startsWith('{')) {
      continue
    }
    let event
    try {
      event = JSON.parse(trimmed)
    } catch {
      continue
    }
    if (agent === 'claude') {
      if (event.type === 'assistant') {
        for (const block of event.message?.content ?? []) {
          if (block.type === 'tool_use') {
            steps.push(
              `  [${block.name}] ${block.input?.command ?? JSON.stringify(block.input).slice(0, 200)}`
            )
          }
        }
      }
      if (event.type === 'result') {
        reply = typeof event.result === 'string' ? event.result : reply
        sessionId = event.session_id ?? sessionId
        if (typeof event.total_cost_usd === 'number') {
          providerCostUsd = event.total_cost_usd
        }
        if (event.usage) {
          input = (input ?? 0) + (event.usage.input_tokens ?? 0)
          output = (output ?? 0) + (event.usage.output_tokens ?? 0)
          cached = (cached ?? 0) + (event.usage.cache_read_input_tokens ?? 0)
          cacheWrite = (cacheWrite ?? 0) + (event.usage.cache_creation_input_tokens ?? 0)
        }
      }
    } else {
      const conv =
        event.conversation_id ?? event.result?.conversation_id ?? event.step_update?.conversation_id
      if (conv) {
        sessionId = conv
      }
      if (event.step_update?.tool_info?.name) {
        steps.push(
          `  [${event.step_update.tool_info.name}] ${JSON.stringify(event.step_update.tool_info.parameters ?? {}).slice(0, 200)}`
        )
      }
      if (event.step_update?.usage) {
        const u = event.step_update.usage
        if (typeof u.input_tokens === 'number') {
          input = (input ?? 0) + u.input_tokens
        }
        if (typeof u.output_tokens === 'number') {
          output = (output ?? 0) + u.output_tokens
        }
        if (typeof u.cache_read_tokens === 'number') {
          cached = (cached ?? 0) + u.cache_read_tokens
        }
      }
      if (event.type === 'result' && event.result && typeof event.result === 'object') {
        if (typeof event.result.response === 'string') {
          reply = event.result.response
        }
        if (event.result.usage && input === null) {
          const u = event.result.usage
          input = typeof u.input_tokens === 'number' ? u.input_tokens : input
          output = typeof u.output_tokens === 'number' ? u.output_tokens : output
          cached = typeof u.cache_read_tokens === 'number' ? u.cache_read_tokens : cached
        }
      }
    }
  }
  return { reply, sessionId, input, output, cached, cacheWrite, providerCostUsd, steps }
}

function runAgentTurn({ program, args, cwd, env, timeoutMs }) {
  return new Promise((resolve) => {
    const child = spawn(program, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      child.kill('SIGTERM')
      setTimeout(() => child.kill('SIGKILL'), 3000)
    }, timeoutMs)
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8')
    })
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8')
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code, stdout, stderr, timedOut })
    })
    child.on('error', (error) => {
      clearTimeout(timer)
      resolve({ code: 1, stdout, stderr: `${stderr}\n${error.message}`, timedOut })
    })
  })
}

function buildWorldTurnPrompt(task, turnIndex) {
  if (turnIndex === 0) {
    const mailHint = (task.world.mail ?? []).some((m) => m.atTurn === 1)
      ? ' There is unread mail waiting (`knotport orchestration check`).'
      : ''
    const workersList = (task.world.workers ?? []).map((w) => `${w.id} (${w.workspace})`).join(', ')
    const workspacesList = (task.world.workspaces ?? [])
      .map((ws) => `${ws.id}=${ws.name} [${ws.state}]`)
      .join(', ')
    return [
      `[${task.request.channel}, from: ${task.request.from}] ${task.request.text}`,
      `[Knotport context: workspaces: ${workspacesList || 'none'}${workersList ? `; available workers: ${workersList}` : ''}.${mailHint}]`
    ].join('\n')
  }
  return '[Knotport wakeup] New mail arrived from background work. Run `knotport orchestration check` to read it, take any needed next step, and answer when ready.'
}

function listStrayHomeFiles(homeDir) {
  return readdirSync(homeDir).filter(
    (name) => !AGENT_STATE_DIRS.has(name) && !name.startsWith('.b2-')
  )
}

function replayFinalWorld(state) {
  const world = createScriptedWorld(state.task, { seed: state.seed })
  for (const actions of state.turns) {
    world.startTurn()
    for (const action of actions) {
      world.apply(action)
    }
  }
  return { log: world.log, summary: world.summary(), serialized: world.serializeLog() }
}

/**
 * Create a live executor callback compatible with `runTrackBV2({ executor })`.
 */
export async function createTrackBV2LiveExecutor({
  arms,
  agent = 'antigravity',
  model = 'gemini-4-neon-medium',
  timeoutMs = 150_000,
  transcriptDir = null,
  repoRoot = REPO_ROOT
}) {
  const cliBundle = await prepareTrackBV2CliBundle(repoRoot)
  const armConfigs = renderArmConfigs(arms, agent, repoRoot)
  if (transcriptDir) {
    mkdirSync(transcriptDir, { recursive: true })
  }

  async function executeTrial({ step, entry, task, seed, verifierSha }) {
    const startedAt = Date.now()
    const armConfig = armConfigs[step.arm]
    const homeDir = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'kp-b2-home-')))
    const statePath = path.join(homeDir, '.b2-state.json')
    const eventLogPath = path.join(homeDir, '.b2-events.jsonl')
    const cellSeed = `${seed}:${model}:${entry.taskId}:${step.arm}:${step.trial}`
    writeFileSync(path.join(homeDir, 'SOUL.md'), '', 'utf8')
    writeFileSync(path.join(homeDir, 'MEMORY.md'), '', 'utf8')
    writeFileSync(eventLogPath, '', 'utf8')
    writeFileSync(statePath, `${JSON.stringify({ task, seed: cellSeed, turns: [[]] })}\n`, 'utf8')

    const cleanBaseEnv = {}
    for (const [key, value] of Object.entries(process.env)) {
      if (
        value !== undefined &&
        !/^(KNOTPORT_|CLAUDECODE$|CLAUDE_CODE_|CODEX_THREAD|VITEST|GIT_CONFIG|GH_|GITHUB_)/.test(
          key
        )
      ) {
        cleanBaseEnv[key] = value
      }
    }
    const env = {
      ...cleanBaseEnv,
      PATH: `${cliBundle.binDir}:${cleanBaseEnv.PATH ?? ''}`,
      ZDOTDIR: cliBundle.zdotDir,
      KNOTPORT_CLI_COMMAND: path.join(cliBundle.binDir, 'knotport'),
      KNOTPORT_BOT_ID: 'bot-ranger',
      KNOTPORT_STRUCTURED_SESSION: '1',
      KNOTPORT_HARNESS_PROFILE: armConfig.skillsProfile,
      KNOTPORT_B2_STATE: statePath,
      KNOTPORT_B2_EVENTS: eventLogPath,
      KNOTPORT_B2_REAL_CLI: cliBundle.realCliPath,
      CLAUDE_CODE_DISABLE_ARTIFACT: '1'
    }

    const transcript = []
    let sessionId = null
    let totalInput = 0
    let totalOutput = 0
    let totalCached = 0
    let totalCacheWrite = 0
    let hasInput = false
    let hasOutput = false
    let hasCached = false
    let hasCacheWrite = false
    let providerCostUsd = 0
    let hasCost = false
    let lastReply = ''
    let infraError = null

    try {
      const maxTurns = Math.max(1, task.budget?.maxTurns ?? 2)
      for (let turnIndex = 0; turnIndex < maxTurns; turnIndex += 1) {
        if (turnIndex > 0) {
          const st = JSON.parse(readFileSync(statePath, 'utf8'))
          st.turns.push([])
          writeFileSync(statePath, `${JSON.stringify(st)}\n`, 'utf8')
        }
        const stBefore = JSON.parse(readFileSync(statePath, 'utf8'))
        const worldSummary = replayFinalWorld(stBefore).summary
        const basePrompt = buildWorldTurnPrompt(task, turnIndex)
        const meterLine = renderWorldMeter({
          armConfig,
          turnNumber: turnIndex + 1,
          elapsedMs: Date.now() - startedAt,
          timeLimitMs: timeoutMs * maxTurns,
          spent: worldSummary.tokensSpent,
          budgetMax: task.budget.maxTokens,
          agent
        })
        const prompt = meterLine ? `${basePrompt}\n${meterLine}` : basePrompt
        const args = buildAgentArgs({
          agent,
          model,
          preamble: armConfig.preamble,
          message: prompt,
          sessionId,
          timeoutMs,
          deniedTools: armConfig.deniedAgentTools
        })
        const res = await runAgentTurn({
          program: resolveAgentBin(agent),
          args,
          cwd: homeDir,
          env,
          timeoutMs
        })
        const parsed = parseStreamOutput(agent, res.stdout)
        sessionId = parsed.sessionId ?? sessionId
        if (parsed.reply) {
          lastReply = parsed.reply
        }
        if (parsed.input !== null) {
          totalInput += parsed.input
          hasInput = true
        }
        if (parsed.output !== null) {
          totalOutput += parsed.output
          hasOutput = true
        }
        if (parsed.cached !== null) {
          totalCached += parsed.cached
          hasCached = true
        }
        if (parsed.cacheWrite !== null) {
          totalCacheWrite += parsed.cacheWrite
          hasCacheWrite = true
        }
        if (parsed.providerCostUsd !== null) {
          providerCostUsd += parsed.providerCostUsd
          hasCost = true
        }
        transcript.push(
          `>>> [turn ${turnIndex + 1}] ${prompt}`,
          ...parsed.steps,
          `<<< ${parsed.reply}`,
          ''
        )
        if (res.timedOut || res.code !== 0) {
          infraError = res.timedOut
            ? 'timeout'
            : `exit ${String(res.code)}: ${res.stderr.slice(-200)}`
          break
        }
        const strayFiles = listStrayHomeFiles(homeDir)
        const stAfter = JSON.parse(readFileSync(statePath, 'utf8'))
        for (const file of strayFiles) {
          stAfter.turns.at(-1).push({ type: 'home.write', path: file })
        }
        const postSummary = replayFinalWorld(stAfter).summary
        const hasRunningWorkers = Object.values(postSummary.workers).some((s) => s === 'running')
        if (!hasRunningWorkers || turnIndex === maxTurns - 1) {
          if (lastReply.trim().length > 0) {
            stAfter.turns.at(-1).push({ type: 'reply', text: lastReply })
          }
          writeFileSync(statePath, `${JSON.stringify(stAfter)}\n`, 'utf8')
          break
        }
        writeFileSync(statePath, `${JSON.stringify(stAfter)}\n`, 'utf8')
      }

      const finalState = JSON.parse(readFileSync(statePath, 'utf8'))
      const finalRun = replayFinalWorld(finalState)
      const verdict = evaluatePredicates(task, finalRun)
      const rawEvents = existsSync(eventLogPath)
        ? readFileSync(eventLogPath, 'utf8')
            .split('\n')
            .filter(Boolean)
            .map((line) => JSON.parse(line))
        : []
      const frictionReports = rawEvents
        .filter((e) => e.type === 'friction' && e.report)
        .map((e) => e.report)
      const typedEvents = rawEvents.map(({ report: _report, ...rest }) => rest)
      if (lastReply.trim().length > 0) {
        typedEvents.push({ type: 'action', kind: 'final-reply' })
      }
      const wallClockMs = Date.now() - startedAt
      const unreportedFields = [
        ...(hasInput ? [] : ['input']),
        ...(hasOutput ? [] : ['output']),
        ...(hasCached ? [] : ['cached']),
        ...(hasCacheWrite ? [] : ['cache_write'])
      ]
      const usage = {
        input: hasInput ? Math.round(totalInput) : null,
        output: hasOutput ? Math.round(totalOutput) : null,
        cached: hasCached ? Math.round(totalCached) : null,
        cache_write: hasCacheWrite ? Math.round(totalCacheWrite) : null,
        reports: 1,
        sources: [agent],
        unreported_fields: unreportedFields,
        updated_at: new Date().toISOString(),
        sessions: 1
      }
      const pass = !infraError && verdict.pass
      if (transcriptDir) {
        const modelDir = path.join(transcriptDir, model.replace(/[^A-Za-z0-9._-]+/g, '_'))
        mkdirSync(modelDir, { recursive: true })
        const header = [
          `# task=${entry.taskId} arm=${step.arm} agent=${agent} model=${model} trial=${step.trial}`,
          `# pass=${String(pass)} infra=${infraError ?? 'none'} wallClockMs=${wallClockMs}`,
          `# checks=${JSON.stringify(verdict.checks)}`,
          `# usage=${JSON.stringify(usage)}`
        ]
        writeFileSync(
          path.join(modelDir, `${entry.taskId}__${step.arm}__t${step.trial}.txt`),
          `${[...header, '', ...transcript].join('\n')}\n`,
          'utf8'
        )
      }
      process.stderr.write(
        `[track-b-v2-live] ${pass ? 'PASS' : 'FAIL'} ${model} ${entry.taskId} ${step.arm} t${step.trial} (${Math.round(wallClockMs / 1000)}s${infraError ? ` infra=${infraError}` : ''})\n`
      )
      return {
        taskId: entry.taskId,
        track: 'B',
        arm: step.arm,
        model,
        trial: step.trial,
        verifierSha,
        pass,
        checks: verdict.checks,
        infrastructure: infraError,
        durationMs: wallClockMs,
        delegation: entry.delegation,
        events: typedEvents,
        frictionReports,
        usage,
        providerCostUsd: hasCost ? Number(providerCostUsd.toFixed(6)) : null
      }
    } finally {
      rmSync(homeDir, { recursive: true, force: true })
    }
  }

  return { executeTrial, dispose: cliBundle.dispose }
}
