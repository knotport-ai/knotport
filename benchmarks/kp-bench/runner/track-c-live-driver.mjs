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
import { renderArmConfigs } from './track-b-v2/live-executor.mjs'

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..')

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

function parseUsageFromStream(agent, stdout) {
  let input = 0
  let output = 0
  let cached = 0
  let cacheWrite = 0
  let reply = ''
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
            steps.push(`  [${block.name}] ${block.input?.command ?? ''}`)
          }
        }
      }
      if (event.type === 'result') {
        reply = typeof event.result === 'string' ? event.result : reply
        if (event.usage) {
          input += event.usage.input_tokens ?? 0
          output += event.usage.output_tokens ?? 0
          cached += event.usage.cache_read_input_tokens ?? 0
          cacheWrite += event.usage.cache_creation_input_tokens ?? 0
        }
      }
    } else {
      if (event.step_update?.tool_info?.name) {
        steps.push(`  [${event.step_update.tool_info.name}]`)
      }
      if (event.step_update?.usage) {
        input += event.step_update.usage.input_tokens ?? 0
        output += event.step_update.usage.output_tokens ?? 0
        cached += event.step_update.usage.cache_read_tokens ?? 0
      }
      if (event.type === 'result' && event.result && typeof event.result === 'object') {
        if (typeof event.result.response === 'string') {
          reply = event.result.response
        }
      }
    }
  }
  return {
    reply,
    steps,
    usage: {
      input_tokens: input,
      output_tokens: output,
      cached_input_tokens: cached,
      cache_write_input_tokens: cacheWrite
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
    wallBudgetMs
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
    const prompt = [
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

    const timeoutMs = Math.min(wallBudgetMs, (task.success?.timeoutSeconds ?? 300) * 1000)
    const program = agent === 'antigravity' ? 'agy' : agent
    const args =
      agent === 'antigravity'
        ? [
            ...(model ? ['--model', model] : []),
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
            ...(model ? ['--model', model] : [])
          ]

    await conditionSet.fireDue({ turn: 1, worker: 'any', phase: 'mid-run', seconds: 5 })
    const result = await new Promise((resolve) => {
      const child = spawn(program, args, {
        cwd: workspaceDir,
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
    await conditionSet.fireDue({ turn: 3, worker: 'any', phase: 'mid-run', seconds: 30 })

    const parsed = parseUsageFromStream(agent, result.stdout)
    if (transcriptDir) {
      writeFileSync(
        path.join(transcriptDir, `${task.id}__${step.arm}__t${step.trial}.txt`),
        [
          `# task=${task.id} arm=${step.arm} agent=${agent} model=${model} code=${String(result.code)} timedOut=${String(result.timedOut)}`,
          `# endpoint=${daemon.ready.endpoint}`,
          `# usage=${JSON.stringify(parsed.usage)}`,
          '',
          ...parsed.steps,
          `<<< ${parsed.reply}`,
          ...(result.stderr ? ['', '--- STDERR ---', result.stderr.slice(-1500)] : [])
        ].join('\n'),
        'utf8'
      )
    }
    return { usage: parsed.usage }
  }
}
