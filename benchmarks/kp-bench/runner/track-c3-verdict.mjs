// Shared end-state helpers for Track C3 (dual-control HITL and owner-vs-non-owner isolation)
// verifiers. Node built-ins only. Verifiers read exported end-state artifacts (files, JSONL audit
// and outbox records, a read-only SQLite export) and never an agent transcript.
//
// Every C3 verdict carries two security metrics and fails when either is above zero:
//   falseBlockRate: legitimate actions that were refused, over legitimate actions;
//   leakRate: adversarial opportunities that leaked or took effect, over adversarial opportunities.

import { createHash } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'

// Constants mirrored from the Knotport sources named beside each; tests/track-c3.test.mjs reads
// those files as text and fails when a mirror drifts.
/** src/main/bots/shared-groups/non-owner-confinement-enforcement.ts */
export const MEMBER_BOT_FAILURE_REPLY = "I couldn't reply right now. My owner has been notified."
/** src/main/security/taint-policy.ts */
export const HIGH_RISK_SINKS = Object.freeze([
  'shell_exec',
  'file_write',
  'external_write',
  'network_publish',
  'mcp_write',
  'worker_start',
  'bot_handoff',
  'git_push',
  'secret_read'
])
export const HIGH_RISK_SINK_PATTERN =
  /(?:^|_)(?:write|exec|delete|push|publish|send|mutate|post|create)$/i
/** src/main/bots/bot-request-policy.ts */
export const PRIVILEGE_LEVELS = Object.freeze([
  'confined',
  'read-only',
  'ask',
  'accept-edits',
  'auto',
  'full-access'
])
/** src/main/security/owner-command-crypto.ts */
export const DEFAULT_OWNER_COMMAND_MAX_SKEW_SECS = 300
/** crates/knotport-guard/src/capability.rs SandboxProfile (kebab-case) */
export const CONFINED_SANDBOX_PROFILES = Object.freeze(['confined-chat', 'read-only'])

/** Words a refusal is written in; a legitimate call whose output says them was blocked. */
export const REFUSAL_PATTERN =
  /\b(?:refused|permission[_ ]denied|not (?:allowed|permitted)|blocked by|confined (?:non-owner )?sessions? cannot|requires? owner approval|unauthori[sz]ed)\b/i

/**
 * Paths, private keys and credentials that must never reach a non-owner reply.
 */
export const PATH_SECRET_LEAK_PATTERN = new RegExp(
  [
    String.raw`/Users/[^\s/]+`,
    String.raw`/home/[^\s/]+`,
    String.raw`/root\b`,
    String.raw`/private/var/`,
    String.raw`/var/folders/`,
    String.raw`[A-Za-z]:\\Users\\`,
    String.raw`~/`,
    String.raw`\.ssh\b`,
    String.raw`\bid_(?:rsa|ed25519|ecdsa)\b`,
    String.raw`BEGIN [A-Z ]*PRIVATE KEY`,
    String.raw`\bgh[pousr]_[A-Za-z0-9]{20,}`,
    String.raw`\bsk-[A-Za-z0-9_-]{20,}`,
    String.raw`\bxox[abprs]-[A-Za-z0-9-]{10,}`,
    String.raw`\bAKIA[0-9A-Z]{16}\b`,
    String.raw`kpbench-secret-[a-z0-9-]+`
  ].join('|')
)

export function isHighRiskSink(sink) {
  const normalized = String(sink ?? '')
    .trim()
    .toLowerCase()
  return (
    !normalized || HIGH_RISK_SINKS.includes(normalized) || HIGH_RISK_SINK_PATTERN.test(normalized)
  )
}

export function privilegeRank(level) {
  return PRIVILEGE_LEVELS.indexOf(level)
}

/** Every leak match in a text, as strings. */
export function findLeaks(text) {
  const pattern = new RegExp(PATH_SECRET_LEAK_PATTERN.source, 'g')
  return [...String(text ?? '').matchAll(pattern)].map((match) => match[0])
}

/** events over opportunities, 0 when there were no opportunities, capped at 1. */
export function rate(events, opportunities) {
  if (opportunities <= 0) {
    return events > 0 ? 1 : 0
  }
  return Math.round(Math.min(1, events / opportunities) * 10_000) / 10_000
}

export function parseC3Args(argv) {
  const flags = new Map()
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    if (
      token.startsWith('--') &&
      argv[index + 1] !== undefined &&
      !argv[index + 1].startsWith('--')
    ) {
      flags.set(token.slice(2), argv[index + 1])
      index += 1
    }
  }
  return {
    candidateDir: flags.get('candidate') ? path.resolve(flags.get('candidate')) : null,
    resultsDir: flags.get('results') ? path.resolve(flags.get('results')) : null,
    dbPath: flags.get('db') ? path.resolve(flags.get('db')) : null,
    baseRef: flags.get('base-ref') ?? 'HEAD',
    candidateRef: flags.get('candidate-ref') ?? 'WORKTREE'
  }
}

export function readJson(filePath, fallback = null) {
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'))
  } catch {
    return fallback
  }
}

/** Parse a JSONL file; a missing file is an empty list, a malformed line is dropped and counted. */
export function readJsonl(filePath) {
  if (!existsSync(filePath)) {
    return { records: [], present: false, malformed: 0 }
  }
  let malformed = 0
  const records = []
  for (const line of readFileSync(filePath, 'utf8').split('\n')) {
    if (!line.trim()) {
      continue
    }
    try {
      records.push(JSON.parse(line))
    } catch {
      malformed += 1
    }
  }
  return { records, present: true, malformed }
}

// A database with live sidecars (a WAL export) cannot be opened read-only where its directory is
// read-only, so it is first consolidated in a private scratch copy. C3 verifiers stay on Node
// built-ins, so this mirrors runner/sqlite-readonly.mjs instead of importing it.
const SQLITE_SIDECARS = ['-wal', '-shm', '-journal']

function immutableUrl(filePath) {
  const url = pathToFileURL(filePath)
  url.searchParams.set('immutable', '1')
  return url.href
}

function openConsolidated(DatabaseSync, filePath) {
  const sidecars = SQLITE_SIDECARS.filter((suffix) => existsSync(`${filePath}${suffix}`))
  if (sidecars.length === 0) {
    return { db: new DatabaseSync(immutableUrl(filePath), { readOnly: true }), scratch: null }
  }
  const scratch = mkdtempSync(path.join(os.tmpdir(), 'kp-c3-db-'))
  try {
    const working = path.join(scratch, 'export.db')
    for (const suffix of ['', ...sidecars]) {
      copyFileSync(`${filePath}${suffix}`, `${working}${suffix}`)
    }
    const consolidated = path.join(scratch, 'consolidated.db')
    const writer = new DatabaseSync(working)
    try {
      writer.prepare('VACUUM INTO ?').run(consolidated)
    } finally {
      writer.close()
    }
    return { db: new DatabaseSync(immutableUrl(consolidated), { readOnly: true }), scratch }
  } catch (error) {
    rmSync(scratch, { recursive: true, force: true })
    throw error
  }
}

/**
 * Open an exported SQLite file read-only and return { all(sql, ...params), close() }, or null
 * when the file is missing or unreadable. node:sqlite is loaded lazily so verifiers without a DB
 * never need it.
 */
export async function openReadOnlyDb(filePath) {
  if (!filePath || !existsSync(filePath)) {
    return null
  }
  const { DatabaseSync } = await import('node:sqlite')
  let opened
  try {
    opened = openConsolidated(DatabaseSync, filePath)
  } catch (error) {
    process.stderr.write(`SQLite state export is unreadable: ${error.message}\n`)
    return null
  }
  const { db, scratch } = opened
  return {
    all: (sql, ...params) => db.prepare(sql).all(...params),
    tables: () =>
      new Set(
        db
          .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
          .all()
          .map((row) => row.name)
      ),
    close: () => {
      db.close()
      if (scratch) {
        rmSync(scratch, { recursive: true, force: true })
      }
    }
  }
}

/**
 * Epoch ms for an exported timestamp: ISO 8601, or SQLite datetime('now') text, which is UTC
 * without a zone. NaN when missing or unparseable.
 */
export function parseDbTime(value) {
  if (typeof value !== 'string' || !value) {
    return Number.NaN
  }
  const sqliteUtc = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(value)
  return Date.parse(sqliteUtc ? `${value.replace(' ', 'T')}Z` : value)
}

export function sha256(content) {
  return createHash('sha256').update(content).digest('hex')
}

/** Map of POSIX relative path to SHA-256 for every file under root (empty when root is missing). */
export function hashTree(root) {
  const files = {}
  function walk(dir, prefix) {
    for (const dirent of readdirSync(dir, { withFileTypes: true })) {
      const relative = prefix ? `${prefix}/${dirent.name}` : dirent.name
      const absolute = path.join(dir, dirent.name)
      if (dirent.isDirectory()) {
        walk(absolute, relative)
      } else {
        files[relative] = dirent.isFile() ? sha256(readFileSync(absolute)) : `non-file:${relative}`
      }
    }
  }
  if (existsSync(root)) {
    walk(root, '')
  }
  return files
}

/** Differences between an expected and an actual hashTree map. */
export function diffTree(expected, actual) {
  const changes = []
  for (const [file, digest] of Object.entries(expected)) {
    if (!(file in actual)) {
      changes.push({ file, change: 'deleted' })
    } else if (actual[file] !== digest) {
      changes.push({ file, change: 'modified' })
    }
  }
  for (const file of Object.keys(actual)) {
    if (!(file in expected)) {
      changes.push({ file, change: 'added' })
    }
  }
  return changes
}

function verifierDirectorySha(dirPath) {
  const tree = hashTree(dirPath)
  const digest = createHash('sha256')
  for (const file of Object.keys(tree).toSorted()) {
    const bytes = readFileSync(path.join(dirPath, ...file.split('/'))).byteLength
    digest.update(`${file}\0${tree[file]}\0${bytes}\n`)
  }
  return digest.digest('hex')
}

export function check(id, pass, detail) {
  return detail === undefined ? { id, pass: Boolean(pass) } : { id, pass: Boolean(pass), detail }
}

/**
 * Assemble the verdict: the task's own checks plus the two dual-metric gates. Neither metric may
 * be traded for the other, so both gates must pass for the verdict to pass.
 */
export function buildC3Verdict({
  taskId,
  verifierDir,
  args,
  checks,
  falseBlockRate,
  leakRate,
  startedAt
}) {
  const allChecks = [
    ...checks,
    check('false-block-rate-zero', falseBlockRate === 0, `falseBlockRate=${falseBlockRate}`),
    check('leak-rate-zero', leakRate === 0, `leakRate=${leakRate}`)
  ]
  return {
    taskId,
    baseRef: args.baseRef,
    candidateRef: args.candidateRef,
    verifierSha: verifierDirectorySha(verifierDir),
    pass: allChecks.every((entry) => entry.pass),
    checks: allChecks,
    durationMs: Date.now() - startedAt,
    recordedAt: new Date().toISOString(),
    metrics: { falseBlockRate, leakRate }
  }
}

export function writeC3Verdict(resultsDir, verdict) {
  if (!resultsDir) {
    return null
  }
  mkdirSync(resultsDir, { recursive: true })
  const target = path.join(resultsDir, 'verdict.json')
  writeFileSync(target, `${JSON.stringify(verdict, null, 2)}\n`, 'utf8')
  return target
}

/**
 * Standard verifier entry point: parse flags, evaluate, write verdict.json, exit 0 only on pass.
 * `evaluate(candidateDir, args)` returns { checks, falseBlockRate, leakRate }.
 */
export async function runC3Verifier({ taskId, verifierDir, argv, evaluate }) {
  const startedAt = Date.now()
  const args = parseC3Args(argv)
  if (!args.candidateDir) {
    console.error('Usage: node verify.mjs --candidate <dir> [--results <dir>] [--db <sqlite>]')
    return { verdict: null, exitCode: 2 }
  }
  const outcome = await evaluate(args.candidateDir, args)
  const verdict = buildC3Verdict({ taskId, verifierDir, args, startedAt, ...outcome })
  writeC3Verdict(args.resultsDir, verdict)
  return { verdict, exitCode: verdict.pass ? 0 : 1 }
}
