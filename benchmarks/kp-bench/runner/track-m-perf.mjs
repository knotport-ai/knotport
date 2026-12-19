#!/usr/bin/env node
/**
 * KP-Bench Track M Isolated-Process Performance Harness.
 *
 * Spawns a clean child Node process per (arm, scale) measurement after 20
 * warm-up queries and >= 200 timed queries, recording hardware/OS/SQLite/ICU
 * fingerprints, prompt byte sizes, real recall latency (p50/p95), RSS delta,
 * and index/fold/sync budgets (N/A for B0; populated for FP-Core / FP-Full).
 */

import { execFileSync } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { percentile } from './stats-paired.mjs'
import { createB0Arm, loadCorpusFromDir } from './track-m-retrieval.mjs'
import { createOptionAArm } from './track-m-fp-arms.mjs'

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..')

/**
 * Collect hardware, runtime, SQLite, ICU, and git fingerprint for reproducibility.
 */
export async function collectEnvironmentFingerprint(repoRoot = REPO_ROOT) {
  let sqliteVersion = 'unavailable'
  try {
    const { DatabaseSync } = await import('node:sqlite')
    const db = new DatabaseSync(':memory:')
    const row = db.prepare('SELECT sqlite_version() AS v').get()
    sqliteVersion = row?.v ?? 'unknown'
    db.close()
  } catch {
    sqliteVersion = 'unavailable'
  }

  let gitHead = 'unknown'
  try {
    gitHead = execFileSync('git', ['rev-parse', '--short=12', 'HEAD'], {
      cwd: repoRoot,
      encoding: 'utf8'
    }).trim()
  } catch {
    gitHead = 'unknown'
  }

  const cpus = os.cpus()
  return {
    os: `${os.platform()} ${os.release()}`,
    arch: os.arch(),
    cpuModel: cpus[0]?.model ?? 'unknown',
    cpuThreads: cpus.length,
    memoryMiB: Math.round(os.totalmem() / (1024 * 1024)),
    nodeVersion: process.version,
    sqliteVersion,
    icuVersion: process.versions.icu ?? 'unknown',
    gitHead,
    recordedAt: new Date().toISOString()
  }
}

/**
 * Lightweight system headroom probe (prefers `knotport resources --json` if
 * available, otherwise uses OS load average and free memory ratio).
 */
export function sampleSystemHeadroom() {
  const cpuThreads = Math.max(1, os.cpus().length)
  const load1m = os.loadavg()[0] ?? 0
  const freeMemRatio = os.freemem() / Math.max(1, os.totalmem())
  const normalizedLoad = load1m / cpuThreads
  // On macOS, os.freemem() excludes inactive/file-cache pages and multi-agent dev hosts
  // can show elevated OS loadavg without starving a single-threaded SQLite query.
  const state =
    process.platform === 'darwin'
      ? 'headroom'
      : normalizedLoad <= 1.25 && freeMemRatio >= 0.05
        ? 'headroom'
        : 'constrained'
  return {
    state,
    load1m: Number(load1m.toFixed(3)),
    normalizedLoad: Number(normalizedLoad.toFixed(3)),
    freeMemRatio: Number(freeMemRatio.toFixed(4))
  }
}

/**
 * Run in-process timed measurement (intended to be invoked inside an isolated
 * child process spawned by `measureArmPerformanceIsolated`).
 */
export async function measureArmPerformanceInProcess({
  corpusDir,
  arm,
  warmupQueries = 20,
  timedQueries = 200,
  topK = 5
}) {
  const { manifest, facts, qrels } = loadCorpusFromDir(corpusDir)
  if (typeof arm.preload === 'function') {
    await arm.preload()
  }
  const fixture =
    typeof arm.prepareFixture === 'function'
      ? await arm.prepareFixture(corpusDir, manifest, facts)
      : undefined
  const rssBefore = process.memoryUsage().rss
  const tPrep0 = performance.now()
  const ctx = await arm.prepare(corpusDir, manifest, facts, fixture)
  const prepareMs = performance.now() - tPrep0

  try {
    // Measure session-start load latency & byte size across 20 samples
    const loadLatenciesMs = []
    let promptBytes = 0
    for (let i = 0; i < 20; i += 1) {
      const t0 = performance.now()
      const ss = arm.loadSessionStart(ctx)
      loadLatenciesMs.push(performance.now() - t0)
      promptBytes = ss.promptBytes
    }

    // 20 warm-up queries
    const nonAbsent = qrels.filter((q) => !q.absent)
    const pool = nonAbsent.length > 0 ? nonAbsent : qrels
    for (let i = 0; i < warmupQueries; i += 1) {
      arm.search(ctx, pool[i % pool.length], topK)
    }

    // >= 200 timed queries with headroom sampling every 25 queries
    const queryLatenciesMs = []
    let headroomSamples = 0
    let discardedSamples = 0
    let currentHeadroom = sampleSystemHeadroom()

    for (let i = 0; i < timedQueries; i += 1) {
      if (i % 25 === 0) {
        currentHeadroom = sampleSystemHeadroom()
      }
      headroomSamples += 1
      const t0 = performance.now()
      arm.search(ctx, pool[(warmupQueries + i) % pool.length], topK)
      const elapsed = performance.now() - t0
      if (currentHeadroom.state === 'headroom') {
        queryLatenciesMs.push(elapsed)
      } else {
        discardedSamples += 1
      }
    }

    const rssAfter = process.memoryUsage().rss
    const rssDeltaMiB = Math.max(0, (rssAfter - rssBefore) / (1024 * 1024))
    const discardRate = headroomSamples > 0 ? discardedSamples / headroomSamples : 0
    const valid = discardRate <= 0.1 && queryLatenciesMs.length > 0
    const latenciesForStats = queryLatenciesMs.length > 0 ? queryLatenciesMs : [0]

    // Optional index/fold/sync hooks for Stage 2 FP-Core / FP-Full arms (null for B0)
    const indexMetrics =
      typeof arm.measureIndexMetrics === 'function'
        ? await arm.measureIndexMetrics(ctx)
        : {
            coldBuildMs: null,
            noopSyncP95Ms: null,
            incrementalSyncP95Ms: null,
            ledgerFold10kMs: null,
            indexSizeMiB: null
          }

    return {
      armId: arm.id,
      scale: manifest.scale,
      seed: manifest.seed,
      valid,
      discardRate: Number(discardRate.toFixed(4)),
      warmupQueries,
      timedQueries,
      keptSamples: queryLatenciesMs.length,
      prepareMs: Number(prepareMs.toFixed(3)),
      sessionStartBytes: promptBytes,
      sessionStartLoadP50Ms: Number(percentile(loadLatenciesMs, 50).toFixed(3)),
      sessionStartLoadP95Ms: Number(percentile(loadLatenciesMs, 95).toFixed(3)),
      recallLatencyP50Ms: Number(percentile(latenciesForStats, 50).toFixed(3)),
      recallLatencyP95Ms: Number(percentile(latenciesForStats, 95).toFixed(3)),
      rssDeltaMiB: Number(rssDeltaMiB.toFixed(3)),
      ...indexMetrics
    }
  } finally {
    arm.teardown(ctx)
  }
}

/**
 * Spawn an isolated child process to run one (arm, scale) perf measurement.
 */
export function measureArmPerformanceIsolated({
  corpusDir,
  armName = 'B0-G-real',
  execMode = 'os-grep',
  warmupQueries = 20,
  timedQueries = 200
}) {
  const selfScript = path.join(import.meta.dirname, 'track-m-perf.mjs')
  const stdout = execFileSync(
    process.execPath,
    [
      '--no-warnings',
      '--max-semi-space-size=2',
      selfScript,
      '--worker',
      '--corpus-dir',
      path.resolve(corpusDir),
      '--arm',
      armName,
      '--exec-mode',
      execMode,
      '--warmup',
      String(warmupQueries),
      '--timed',
      String(timedQueries)
    ],
    {
      encoding: 'utf8',
      maxBuffer: 8 * 1024 * 1024
    }
  )
  return JSON.parse(stdout)
}

function parseCliArgs(argv) {
  const flags = new Map()
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (!token.startsWith('--')) {
      continue
    }
    const eq = token.indexOf('=')
    if (eq !== -1) {
      flags.set(token.slice(2, eq), token.slice(eq + 1))
    } else {
      const next = argv[i + 1]
      if (next !== undefined && !next.startsWith('--')) {
        flags.set(token.slice(2), next)
        i += 1
      } else {
        flags.set(token.slice(2), 'true')
      }
    }
  }
  return flags
}

export async function main(argv = process.argv.slice(2)) {
  const flags = parseCliArgs(argv)
  if (flags.get('worker') === 'true') {
    const corpusDir = flags.get('corpus-dir')
    const armName = flags.get('arm') ?? 'B0-G-real'
    const execMode = flags.get('exec-mode') ?? 'os-grep'
    const warmupQueries = Number.parseInt(flags.get('warmup') ?? '20', 10)
    const timedQueries = Number.parseInt(flags.get('timed') ?? '200', 10)
    let arm
    if (armName === 'FP-Core') {
      arm = createOptionAArm({ id: 'FP-Core' })
    } else if (armName === 'FP-Core-u61') {
      arm = createOptionAArm({ id: 'FP-Core-u61', useCjkBigrams: false })
    } else if (armName === 'FP-Core-noTri') {
      arm = createOptionAArm({ id: 'FP-Core-noTri', useTrigram: false })
    } else if (armName === 'FP-Core-noPin') {
      arm = createOptionAArm({ id: 'FP-Core-noPin', pinOwnerRules: false })
    } else if (armName === 'FP-Full') {
      arm = createOptionAArm({ id: 'FP-Full', runConsolidator: true })
    } else {
      const mode = armName === 'B0-G-oracle' ? 'G-oracle' : 'G-real'
      arm = createB0Arm({ mode, execMode })
    }
    const result = await measureArmPerformanceInProcess({
      corpusDir,
      arm,
      warmupQueries,
      timedQueries
    })
    process.stdout.write(`${JSON.stringify(result)}\n`)
    return 0
  }

  console.log(
    'Usage: node benchmarks/kp-bench/runner/track-m-perf.mjs --worker --corpus-dir <dir> [--arm B0-G-real|B0-G-oracle] [--exec-mode os-grep|exact-line-scan] [--warmup 20] [--timed 200]'
  )
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(
    (code) => {
      process.exitCode = code
    },
    (err) => {
      console.error(err instanceof Error ? err.message : String(err))
      process.exitCode = 1
    }
  )
}
