#!/usr/bin/env node
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { main as harnessAuditMain } from './harness-audit.mjs'
import { main as promptAuditMain } from './prompt-audit.mjs'
import {
  createSchemaValidators,
  formatAjvErrors,
  validateBenchmarkSuite
} from './schema-validation.mjs'
import { createEmptyScorecard, loadPriceTable, renderScorecardMarkdown } from './scorecard.mjs'
import { parseArmList, parseTargetList, runTrackB, runTrackBLive } from './track-b.mjs'
import { main as trackBV2Main } from './track-b-v2/run-track-b-v2.mjs'
import { main as trackCLiveMain } from './track-c-live.mjs'

const BENCH_ROOT = path.resolve(import.meta.dirname, '..')

function parseCliArgs(argv) {
  const positionals = []
  const flags = new Map()
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    if (token.startsWith('--')) {
      const eqIndex = token.indexOf('=')
      if (eqIndex !== -1) {
        flags.set(token.slice(2, eqIndex), token.slice(eqIndex + 1))
      } else {
        const next = argv[index + 1]
        if (next !== undefined && !next.startsWith('--')) {
          flags.set(token.slice(2), next)
          index += 1
        } else {
          flags.set(token.slice(2), 'true')
        }
      }
    } else {
      positionals.push(token)
    }
  }
  return { command: positionals[0] ?? 'help', positionals, flags }
}

function printUsage() {
  console.log(
    [
      'KP-Bench Runner CLI',
      '',
      'Usage:',
      '  node benchmarks/kp-bench/runner/run.mjs validate [--tasks-dir <dir>] [--json]',
      '  node benchmarks/kp-bench/runner/run.mjs emit-empty-scorecard [--out-dir <dir>] [--out-json <file>] [--out-md <file>] [--k <n>] [--bench-sha <sha>] [--harness-sha <sha>]',
      '  node benchmarks/kp-bench/runner/run.mjs [run] --track B [--arms <csv>] [--model <id>] [--agent <id>] [--targets <agent:model,...>] [--tasks <csv>] [--concurrency <n>] [--k <n>] [--seed <seed>] [--manifest <file>] (--stub | --live) [--resume] [--out <dir>] [--bench-sha <sha>] [--harness-sha <sha>]',
      '  node benchmarks/kp-bench/runner/run.mjs [run] --track B2 --stub [--arms U,C,H,bare] [--tasks <csv>] [--dimensions <csv>] [--k <n>] [--seed <seed>] [--model <id>] [--include-held-out] [--out <dir>] [--json]',
      '  node benchmarks/kp-bench/runner/run.mjs [run] --track C (--stub | --live) [--tasks c-core|<csv>] [--arms U,C] [--k <n>] [--slots <n>] [--seed <seed>] [--model <id>] [--out <dir>]',
      '  node benchmarks/kp-bench/runner/run.mjs prompt-audit --friction <friction.json> [--guides-root <repo-root>] [--proposal-out <dir-or-file>] [--json]',
      '  node benchmarks/kp-bench/runner/run.mjs harness-audit --baseline <prev.json> --candidate <next.json> [--config <harness-profiles.jsonc>] [--proposal-out <dir-or-file>] [--json]'
    ].join('\n')
  )
}

function forwardTrackArgs(argv, { mapConcurrencyToSlots = false } = {}) {
  const forwarded = []
  let index = argv[0] === 'run' ? 1 : 0
  for (; index < argv.length; index += 1) {
    const token = argv[index]
    if (token === '--track') {
      index += 1
      continue
    }
    if (token.startsWith('--track=')) {
      continue
    }
    if (token.startsWith('--') && token.includes('=')) {
      const eqIndex = token.indexOf('=')
      let flagName = token.slice(2, eqIndex)
      const value = token.slice(eqIndex + 1)
      if (flagName === 'out-dir') {
        flagName = 'out'
      } else if (mapConcurrencyToSlots && flagName === 'concurrency') {
        flagName = 'slots'
      }
      forwarded.push(`--${flagName}`, value)
      continue
    }
    if (token === '--out-dir') {
      forwarded.push('--out')
      continue
    }
    if (mapConcurrencyToSlots && token === '--concurrency') {
      forwarded.push('--slots')
      continue
    }
    forwarded.push(token)
  }
  return forwarded
}

export function runValidateCommand(flags) {
  const tasksDir = flags.has('tasks-dir')
    ? path.resolve(flags.get('tasks-dir'))
    : path.join(BENCH_ROOT, 'tasks')
  const report = validateBenchmarkSuite({ benchRoot: BENCH_ROOT, tasksDir })

  if (flags.get('json') === 'true') {
    console.log(JSON.stringify(report, null, 2))
  } else {
    for (const error of report.globalErrors) {
      console.error(`ERROR: ${error}`)
    }
    for (const task of report.tasks) {
      const label = task.taskId ?? task.relativePath
      if (task.ok) {
        console.log(`PASS  ${label} (${task.relativePath})`)
      } else {
        console.error(`FAIL  ${label} (${task.relativePath})`)
        for (const error of task.errors) {
          console.error(`  - ${error}`)
        }
      }
    }
    console.log(
      `Validated ${report.taskCount} task(s): ${report.passedCount} passed, ${report.failedCount} failed.`
    )
  }
  return report.ok ? 0 : 1
}

export function runEmitEmptyScorecardCommand(flags) {
  const kValue = flags.has('k') ? Number.parseInt(flags.get('k'), 10) : 3
  if (!Number.isInteger(kValue) || kValue < 1) {
    console.error(`Invalid --k value: ${flags.get('k')}`)
    return 1
  }

  const priceTable = loadPriceTable(path.join(BENCH_ROOT, 'runner', 'prices.jsonc'))
  const scorecard = createEmptyScorecard({
    benchSha: flags.get('bench-sha') ?? null,
    harnessSha: flags.get('harness-sha') ?? null,
    priceTableDate: priceTable.effectiveDate ?? null,
    k: kValue
  })

  const validators = createSchemaValidators(path.join(BENCH_ROOT, 'schema'))
  if (!validators.validateScorecard(scorecard)) {
    console.error('Generated scorecard failed schema validation:')
    for (const error of formatAjvErrors(validators.validateScorecard.errors)) {
      console.error(`  - ${error}`)
    }
    return 1
  }

  const jsonOutput = `${JSON.stringify(scorecard, null, 2)}\n`
  const markdownOutput = renderScorecardMarkdown(scorecard)

  const outDir = flags.get('out-dir')
  const outJson = flags.get('out-json') ?? (outDir ? path.join(outDir, 'scorecard.json') : null)
  const outMd = flags.get('out-md') ?? (outDir ? path.join(outDir, 'scorecard.md') : null)

  if (outJson) {
    mkdirSync(path.dirname(path.resolve(outJson)), { recursive: true })
    writeFileSync(path.resolve(outJson), jsonOutput, 'utf8')
  }
  if (outMd) {
    mkdirSync(path.dirname(path.resolve(outMd)), { recursive: true })
    writeFileSync(path.resolve(outMd), markdownOutput, 'utf8')
  }

  if (!outJson && !outMd) {
    process.stdout.write(jsonOutput)
  } else {
    console.log(
      `Emitted empty scorecard (unpublishable=${scorecard.unpublishable}): ${[outJson, outMd].filter(Boolean).join(', ')}`
    )
  }
  return 0
}

export async function runTrackCommand(flags, rawArgv = []) {
  const track = flags.get('track')
  if (track === 'B2') {
    if (flags.get('stub') === 'true' && flags.get('live') === 'true') {
      console.error('Track B2 accepts at most one of --stub or --live.')
      return 1
    }
    try {
      return await trackBV2Main(forwardTrackArgs(rawArgv))
    } catch (error) {
      console.error(`Track B2 error: ${error instanceof Error ? error.message : String(error)}`)
      return 1
    }
  }
  if (track === 'C') {
    return await trackCLiveMain(forwardTrackArgs(rawArgv, { mapConcurrencyToSlots: true }))
  }
  if (track !== 'B') {
    console.error(`Unsupported --track "${String(track ?? '')}". Currently supported: B, B2, C`)
    return 1
  }
  const kValue = flags.has('k') ? Number.parseInt(flags.get('k'), 10) : null
  if (kValue !== null && (!Number.isInteger(kValue) || kValue < 1)) {
    console.error(`Invalid --k value: ${flags.get('k')}`)
    return 1
  }
  const concurrency = flags.has('concurrency') ? Number.parseInt(flags.get('concurrency'), 10) : 2
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    console.error(`Invalid --concurrency value: ${flags.get('concurrency')}`)
    return 1
  }
  const timeoutMs = flags.has('timeout-ms') ? Number.parseInt(flags.get('timeout-ms'), 10) : 240_000
  const taskIds = flags.has('tasks')
    ? flags
        .get('tasks')
        .split(',')
        .map((entry) => entry.trim())
        .filter(Boolean)
    : null

  try {
    const outDir = flags.get('out') ?? flags.get('out-dir') ?? null
    const stub = flags.get('stub') === 'true'
    const live = flags.get('live') === 'true'
    // A live run calls paid model CLIs, so it is never the default: one mode must be named.
    if (stub === live) {
      console.error(
        'Track B needs exactly one of --stub (offline, deterministic) or --live (runs real agent CLIs and incurs model API costs).'
      )
      return 1
    }
    const common = {
      benchRoot: BENCH_ROOT,
      manifestPath: flags.has('manifest')
        ? path.resolve(flags.get('manifest'))
        : path.join(BENCH_ROOT, 'tasks', 'B', 'ablation-smoke.yaml'),
      arms: parseArmList(flags.get('arms')),
      model: flags.get('model') ?? 'claude-opus-5-5',
      agent: flags.get('agent') ?? 'claude',
      k: kValue,
      seed: flags.get('seed') ?? '42',
      outDir,
      benchSha: flags.get('bench-sha') ?? null,
      harnessSha: flags.get('harness-sha') ?? null
    }
    const result = stub
      ? runTrackB({
          ...common,
          agentVersion: flags.get('agent-version') ?? null,
          stub: true
        })
      : await runTrackBLive({
          ...common,
          targets: parseTargetList(flags.get('targets')),
          taskIds,
          concurrency,
          timeoutMs,
          resume: flags.get('resume') === 'true'
        })

    if (outDir) {
      console.log(
        `Track B completed (${result.schedule.length} trials, unpublishable=${result.scorecard.unpublishable}): ${path.resolve(outDir)}`
      )
    } else {
      process.stdout.write(`${JSON.stringify(result.scorecard, null, 2)}\n`)
    }
    return 0
  } catch (error) {
    console.error(`Track B error: ${error.message}`)
    return 1
  }
}

export async function main(argv = process.argv.slice(2)) {
  const { command, flags } = parseCliArgs(argv)
  if ((command === 'help' && flags.has('track')) || command === 'run') {
    return await runTrackCommand(flags, argv)
  }
  if (command === 'help' || command === '--help' || command === '-h') {
    printUsage()
    return 0
  }
  if (command === 'validate') {
    return runValidateCommand(flags)
  }
  if (command === 'emit-empty-scorecard') {
    return runEmitEmptyScorecardCommand(flags)
  }
  if (command === 'prompt-audit') {
    return promptAuditMain(argv.slice(1))
  }
  if (command === 'harness-audit') {
    return harnessAuditMain(argv.slice(1))
  }
  console.error(`Unknown command: ${command}`)
  printUsage()
  return 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(
    (code) => {
      process.exitCode = code
    },
    (error) => {
      console.error(error instanceof Error ? error.message : String(error))
      process.exitCode = 1
    }
  )
}
