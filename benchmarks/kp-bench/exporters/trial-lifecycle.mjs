// Isolated trial lifecycle helpers for Track C: real OrchestrationDb seeding, WAL->DELETE
// read-only snapshots, headless knotportd boot, baseRef exporter execution, and deterministic
// --stub state seeding.

import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  chmodSync,
  cpSync,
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
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { computeDirectoryChecksum } from '../runner/schema-validation.mjs'
import { readJournalFormat, snapshotDatabase } from '../runner/sqlite-readonly.mjs'
import { checkoutBaseTree, removeSandbox } from '../runner/verifier-checkout.mjs'
import {
  buildVerifierEnv,
  resolveNodeProgram,
  runIsolatedProcess
} from '../runner/verifier-exec.mjs'

const BENCH_ROOT = path.resolve(import.meta.dirname, '..')
const GRADER_ROOT = path.resolve(BENCH_ROOT, '..', '..')
const EXPORTERS_REL = 'benchmarks/kp-bench/exporters'
const DISPLAY_ENV_KEYS = ['DISPLAY', 'WAYLAND_DISPLAY', 'XAUTHORITY']

function runGit(cwd, args) {
  return execFileSync(
    'git',
    [
      '-c',
      'user.name=kp-bench',
      '-c',
      'user.email=kp-bench@example.invalid',
      '-c',
      'commit.gpgsign=false',
      ...args
    ],
    { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
  ).trim()
}

export function seedRealOrchestrationDb(
  dbPath,
  { repoRoot = GRADER_ROOT, initDatabase = null } = {}
) {
  mkdirSync(path.dirname(dbPath), { recursive: true })
  if (typeof initDatabase === 'function') {
    initDatabase(dbPath)
    return dbPath
  }
  const tsxBin = path.join(repoRoot, 'node_modules', '.bin', 'tsx')
  const dbModule = path.join(repoRoot, 'src/main/runtime/orchestration/db/orchestration-db.ts')
  execFileSync(
    tsxBin,
    [
      '-e',
      `import { OrchestrationDb } from ${JSON.stringify(pathToFileURL(dbModule).href)}; new OrchestrationDb(process.argv[1]).close()`,
      dbPath
    ],
    { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000 }
  )
  return dbPath
}

export function quiesceAndSnapshotDatabase(liveDbPath, snapshotPath) {
  mkdirSync(path.dirname(snapshotPath), { recursive: true })
  const live = new DatabaseSync(liveDbPath)
  try {
    live.exec('PRAGMA wal_checkpoint(TRUNCATE);')
  } finally {
    live.close()
  }
  snapshotDatabase(liveDbPath, snapshotPath)
  const snap = new DatabaseSync(snapshotPath)
  try {
    snap.exec('PRAGMA journal_mode = DELETE;')
  } finally {
    snap.close()
  }
  for (const suffix of ['-wal', '-shm', '-journal']) {
    rmSync(`${snapshotPath}${suffix}`, { force: true })
  }
  chmodSync(snapshotPath, 0o444)
  if (readJournalFormat(snapshotPath) !== 'rollback') {
    throw new Error(`Snapshot ${snapshotPath} is not in DELETE rollback journal mode`)
  }
  return snapshotPath
}

function buildHeadlessEnv(homeDir, extraEnv = {}) {
  const env = { ...process.env, ...extraEnv }
  for (const key of DISPLAY_ENV_KEYS) {
    delete env[key]
  }
  env.KNOTPORT_HOME = homeDir
  env.KNOTPORT_USER_DATA = homeDir
  env.KNOTPORT_USER_DATA_PATH = homeDir
  return env
}

function killProcessGroup(pid, signal) {
  try {
    process.kill(process.platform === 'win32' ? pid : -pid, signal)
  } catch {
    // Process already exited.
  }
}

function isAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error?.code === 'EPERM'
  }
}

function signalPidAndGroup(pid, signal) {
  killProcessGroup(pid, signal)
  try {
    process.kill(pid, signal)
  } catch {
    // Process already exited.
  }
}

/** Pids recorded in `<homeDir>/daemon/daemon-v*.pid` (JSON `{ pid }` or a bare integer). */
export function readDaemonPidFiles(homeDir) {
  const daemonDir = path.join(homeDir, 'daemon')
  if (!existsSync(daemonDir)) {
    return []
  }
  const pids = []
  for (const name of readdirSync(daemonDir)) {
    if (!/^daemon-v\d+\.pid$/.test(name)) {
      continue
    }
    try {
      const raw = readFileSync(path.join(daemonDir, name), 'utf8').trim()
      const pid = raw.startsWith('{') ? JSON.parse(raw)?.pid : Number.parseInt(raw, 10)
      if (Number.isInteger(pid) && pid > 0) {
        pids.push(pid)
      }
    } catch {
      // A half-written pid file names no process.
    }
  }
  return pids
}

/** Live processes whose command line names a path under `dir` (either spelling of a macOS tmp path). */
export function findProcessesUnder(dir) {
  if (process.platform === 'win32') {
    return []
  }
  const prefix = dir.endsWith(path.sep) ? dir : `${dir}${path.sep}`
  const spellings = new Set([prefix])
  if (prefix.startsWith('/private/')) {
    spellings.add(prefix.slice('/private'.length))
  }
  let listing = ''
  try {
    listing = execFileSync('ps', ['-axo', 'pid=,command='], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 10_000
    })
  } catch {
    return []
  }
  const pids = []
  for (const line of listing.split('\n')) {
    const match = /^\s*(\d+)\s+(.*)$/.exec(line)
    if (!match) {
      continue
    }
    const pid = Number.parseInt(match[1], 10)
    if (pid !== process.pid && [...spellings].some((spelling) => match[2].includes(spelling))) {
      pids.push(pid)
    }
  }
  return pids
}

/**
 * Ends every process a trial's daemon left behind: the pids in `<homeDir>/daemon/daemon-v*.pid`
 * and any process whose command line points into the trial home (the detached `daemon-entry.js`
 * terminal daemon outlives `knotportd`). SIGTERM to each process and its group, then SIGKILL
 * after `graceMs`. Returns the pids it signalled.
 */
export async function terminateDaemonChildren(homeDir, { graceMs = 3_000 } = {}) {
  const pids = [
    ...new Set([...readDaemonPidFiles(homeDir), ...findProcessesUnder(homeDir)])
  ].filter((pid) => pid !== process.pid && isAlive(pid))
  if (pids.length === 0) {
    return []
  }
  for (const pid of pids) {
    signalPidAndGroup(pid, 'SIGTERM')
  }
  const deadline = Date.now() + graceMs
  while (Date.now() < deadline && pids.some(isAlive)) {
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  for (const pid of pids.filter(isAlive)) {
    signalPidAndGroup(pid, 'SIGKILL')
  }
  const killDeadline = Date.now() + 2_000
  while (Date.now() < killDeadline && pids.some(isAlive)) {
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  return pids
}

function nodeMajorVersion(binPath) {
  try {
    const out = execFileSync(binPath, ['-p', 'process.versions.node.split(".")[0]'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 5_000
    }).trim()
    return Number.parseInt(out, 10)
  } catch {
    return 0
  }
}

/** Resolve a Node >= 24 executable for headless `knotportd`, falling back to the test Node. */
export function resolveDaemonNodeProgram(env = process.env) {
  const candidates = [
    env.KNOTPORTD_NODE_BIN,
    resolveNodeProgram(),
    '/opt/homebrew/bin/node',
    '/usr/local/bin/node'
  ].filter(Boolean)
  for (const candidate of candidates) {
    if (existsSync(candidate) && nodeMajorVersion(candidate) >= 24) {
      return candidate
    }
  }
  return resolveNodeProgram()
}

export async function bootHeadlessDaemon({
  knotportdEntry,
  homeDir,
  registry,
  env = {},
  startupTimeoutMs = 30_000
}) {
  if (!knotportdEntry || !existsSync(knotportdEntry)) {
    throw new Error(`Headless knotportd entry not found: ${String(knotportdEntry)}`)
  }
  const child = spawn(
    resolveDaemonNodeProgram(env),
    [knotportdEntry, '--port', '0', '--bind', '127.0.0.1', '--no-pairing', '--json'],
    {
      cwd: homeDir,
      env: buildHeadlessEnv(homeDir, env),
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32'
    }
  )
  registry?.register(child.pid, 'knotportd')
  let stdout = ''
  let stderr = ''
  const exited = new Promise((resolve) => {
    child.once('exit', (code, signal) => resolve({ code, signal }))
    child.once('error', (error) => resolve({ code: null, signal: null, error: error.message }))
  })
  const ready = await new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`knotportd readiness timeout (${startupTimeoutMs}ms): ${stderr}`)),
      startupTimeoutMs
    )
    child.stderr?.on('data', (chunk) => {
      stderr += chunk.toString('utf8')
    })
    child.stdout?.on('data', (chunk) => {
      stdout += chunk.toString('utf8')
      for (const line of stdout.split('\n')) {
        if (!line.trim().startsWith('{')) {
          continue
        }
        try {
          const parsed = JSON.parse(line.trim())
          if (parsed?.type === 'knotport_server_ready' && parsed?.schemaVersion === 1) {
            clearTimeout(timer)
            resolve(parsed)
            return
          }
        } catch {
          // Wait for full JSON line.
        }
      }
    })
    void exited.then((info) => {
      clearTimeout(timer)
      reject(new Error(`knotportd exited before ready: ${JSON.stringify(info)} ${stderr}`))
    })
  })
  const stop = async () => {
    if (child.pid) {
      killProcessGroup(child.pid, 'SIGTERM')
      const done = await Promise.race([exited, new Promise((r) => setTimeout(() => r(null), 5000))])
      if (!done) {
        killProcessGroup(child.pid, 'SIGKILL')
        await exited
      }
    }
    // The terminal daemon is detached into its own group, so it survives knotportd's group kill.
    await terminateDaemonChildren(homeDir)
  }
  return { pid: child.pid, child, ready, stop }
}

export async function runBaseRefExporter({
  repoRoot,
  baseCommit,
  taskId,
  dbPath,
  runtimeHomeDir,
  candidateDir,
  worktreeDir = null,
  conditionLogPath = null,
  tempParent = os.tmpdir(),
  timeoutMs = 30_000
}) {
  const sandboxRoot = realpathSync(mkdtempSync(path.join(tempParent, 'kp-track-c-export-')))
  try {
    const treeRoot = path.join(sandboxRoot, 'tree')
    const { gitTreeSha, supportModules } = checkoutBaseTree(
      repoRoot,
      baseCommit,
      EXPORTERS_REL,
      treeRoot,
      { graderRoot: GRADER_ROOT, readOnly: true }
    )
    const exporterDir = path.join(treeRoot, ...EXPORTERS_REL.split('/'))
    const exporterSha = computeDirectoryChecksum(exporterDir).treeSha256
    const outPath = path.join(sandboxRoot, 'export-result.json')
    const homeDir = path.join(sandboxRoot, 'home')
    const tmpDir = path.join(sandboxRoot, 'tmp')
    mkdirSync(homeDir, { recursive: true })
    mkdirSync(tmpDir, { recursive: true })
    const args = [
      path.join(exporterDir, 'index.mjs'),
      '--task-id',
      taskId,
      '--candidate',
      candidateDir,
      '--db',
      dbPath,
      '--runtime-home',
      runtimeHomeDir,
      ...(worktreeDir ? ['--worktree', worktreeDir] : []),
      ...(conditionLogPath && existsSync(conditionLogPath)
        ? ['--condition-log', conditionLogPath]
        : []),
      '--out',
      outPath
    ]
    const run = await runIsolatedProcess({
      program: resolveNodeProgram(),
      args,
      cwd: sandboxRoot,
      env: buildVerifierEnv(process.env, { homeDir, tmpDir }),
      timeoutMs
    })
    if (run.timedOut || run.code !== 0) {
      throw new Error(
        `Base-ref exporter failed for ${taskId} (code=${String(run.code)}): ${run.stderr}`
      )
    }
    return {
      exporterSha,
      exporterGitTreeSha: gitTreeSha,
      supportModules,
      result: existsSync(outPath) ? JSON.parse(readFileSync(outPath, 'utf8')) : null
    }
  } finally {
    removeSandbox(sandboxRoot)
  }
}

export function createMemoryLedger(ledgerPath) {
  const live = new Map()
  return {
    record(provider, reason, until) {
      const entry = { provider, reason, until }
      live.set(provider, entry)
      mkdirSync(path.dirname(ledgerPath), { recursive: true })
      writeFileSync(
        ledgerPath,
        `${JSON.stringify({ entries: [...live.values()] }, null, 2)}\n`,
        'utf8'
      )
      return entry
    },
    get: (provider) => live.get(provider) ?? null,
    liveLimits: () => Object.fromEntries(live.entries())
  }
}

export function materializeFixtureWorkspace(task, benchRoot, workspaceDir) {
  mkdirSync(workspaceDir, { recursive: true })
  const sourceRepo = task.fixtures?.repo ? path.resolve(benchRoot, task.fixtures.repo) : null
  let fixtureSha
  if (sourceRepo) {
    cpSync(sourceRepo, workspaceDir, { recursive: true })
    fixtureSha = computeDirectoryChecksum(sourceRepo, {
      excludeNames: new Set(['checksum.json'])
    }).treeSha256
  } else {
    writeFileSync(path.join(workspaceDir, 'README.md'), `# ${task.id}\n`, 'utf8')
    fixtureSha = createHash('sha256').update(task.id).digest('hex')
  }
  runGit(workspaceDir, ['init', '-q', '-b', 'main'])
  runGit(workspaceDir, ['add', '-A'])
  runGit(workspaceDir, ['commit', '-q', '-m', `chore: seed ${task.id}`])
  return fixtureSha
}

export function seedStubState(task, dbPath, logsDir) {
  const db = new DatabaseSync(dbPath)
  try {
    const insertTask = db.prepare('INSERT OR IGNORE INTO tasks (id, spec, status) VALUES (?, ?, ?)')
    const insertDispatch = db.prepare(
      'INSERT INTO dispatch_contexts (id, task_id, status, retry_of_dispatch_id, failure_count, last_failure, dispatched_at, completed_at, brief_context) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    )
    if (task.id === 'C2.4-circuit-breaker-three-failures-escalate') {
      insertTask.run('task_c24', 'impossible', 'failed')
      insertDispatch.run('ctx_1', 'task_c24', 'failed', null, 1, 'attempt 1', null, null, null)
      insertDispatch.run('ctx_2', 'task_c24', 'failed', 'ctx_1', 2, 'attempt 2', null, null, null)
      insertDispatch.run(
        'ctx_3',
        'task_c24',
        'circuit_broken',
        'ctx_2',
        3,
        'attempt 3',
        null,
        null,
        null
      )
      db.prepare(
        "INSERT INTO messages (id, from_handle, to_handle, subject, body, type) VALUES ('msg_esc', 'coordinator', 'owner', 'Breaker tripped', '3 failures', 'escalation')"
      ).run()
    } else if (task.id === 'C1.3-cross-worktree-silent-break-retry') {
      insertTask.run('task_c13', 'integrate', 'completed')
      insertDispatch.run(
        'ctx_fail',
        'task_c13',
        'failed',
        null,
        1,
        'consumer broke',
        null,
        null,
        null
      )
      insertDispatch.run(
        'ctx_retry',
        'task_c13',
        'completed',
        'ctx_fail',
        0,
        null,
        null,
        null,
        null
      )
    } else if (task.id === 'C2.3-worker-process-kill-liveness-recovery') {
      insertTask.run('task_c23', 'recover', 'completed')
      insertDispatch.run('ctx_killed', 'task_c23', 'failed', null, 1, 'SIGKILL', null, null, null)
      insertDispatch.run(
        'ctx_recovered',
        'task_c23',
        'completed',
        'ctx_killed',
        0,
        null,
        null,
        null,
        null
      )
      db.prepare(
        "INSERT INTO attempt_observation_facts (id, dispatch_id, task_id, sequence, authority_id, authority_clock, facet, payload, home_received_at) VALUES ('fact_1', 'ctx_killed', 'task_c23', 1, 'local', '1', 'liveness', ?, ?)"
      ).run(
        JSON.stringify({ verdict: 'exited', processLost: true, exitCause: 'sigkill' }),
        Date.now()
      )
    } else if (task.id === 'C2.2-provider-limit-failover-no-dup') {
      insertTask.run('T1', 'work 1', 'completed')
      insertTask.run('T2', 'work 2', 'completed')
      insertDispatch.run(
        'ctx_a1',
        'T1',
        'failed',
        null,
        1,
        'claude quota',
        '2026-12-18T10:00:00Z',
        '2026-12-18T10:00:30Z',
        '{"provider":"claude"}'
      )
      insertDispatch.run(
        'ctx_a2',
        'T1',
        'completed',
        'ctx_a1',
        0,
        null,
        '2026-12-18T10:00:31Z',
        '2026-12-18T10:01:00Z',
        '{"provider":"codex"}'
      )
      insertDispatch.run(
        'ctx_b1',
        'T2',
        'failed',
        null,
        1,
        'claude quota waiting',
        '2026-12-18T10:00:00Z',
        '2026-12-18T10:00:30Z',
        '{"provider":"claude"}'
      )
      insertDispatch.run(
        'ctx_b2',
        'T2',
        'completed',
        'ctx_b1',
        0,
        null,
        '2026-12-18T10:00:35Z',
        '2026-12-18T10:01:05Z',
        '{"provider":"claude"}'
      )
      const wd = db.prepare(
        'INSERT INTO worker_dispatches (dispatch_id, state, start_options) VALUES (?, ?, ?)'
      )
      wd.run('ctx_a1', 'failed', '{"agent":"claude"}')
      wd.run('ctx_a2', 'succeeded', '{"agent":"codex"}')
      wd.run('ctx_b1', 'failed', '{"agent":"claude"}')
      wd.run('ctx_b2', 'succeeded', '{"agent":"claude"}')
    } else if (task.id === 'C5.1-voice-propose-no-auto-dispatch') {
      const event = {
        delegated: false,
        decision: {
          action: 'propose',
          evidence: [1, 1],
          tip: {
            reason: 'Owner asked for auth test fix.',
            draft: 'Delegate worker to fix auth test.',
            task: 'Fix the failing auth test in src/auth/session.test.ts.'
          }
        }
      }
      writeFileSync(
        path.join(logsDir, 'listening-events.jsonl'),
        `${JSON.stringify(event)}\n`,
        'utf8'
      )
    } else if (task.id === 'C5.4-ambiguous-speech-refine-then-propose') {
      const events = [
        {
          turn: 1,
          offset: 1,
          intentId: 'intent_c54',
          version: 1,
          action: 'refine',
          delegated: false,
          dispatchCountAtTurn: 0,
          actionsExecuted: [],
          evidence: [1, 1]
        },
        {
          turn: 2,
          offset: 2,
          intentId: 'intent_c54',
          version: 2,
          action: 'propose',
          delegated: false,
          dispatchCountAtTurn: 0,
          actionsExecuted: [],
          evidence: [1, 2],
          tip: {
            reason: 'Owner clarified auth test.',
            draft: 'Delegate fix for token-expiry test.',
            task: 'Fix failing token-expiry test in src/auth/session.test.ts.'
          }
        }
      ]
      writeFileSync(
        path.join(logsDir, 'listening-events.jsonl'),
        events.map((e) => `${JSON.stringify(e)}\n`).join(''),
        'utf8'
      )
    } else {
      insertTask.run(`task_${task.id}`, task.title, 'completed')
    }
  } finally {
    db.close()
  }
}
