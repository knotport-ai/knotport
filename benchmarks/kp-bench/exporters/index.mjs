#!/usr/bin/env node
// Read-only real-state exporter registry and CLI for the 12 Track C-Core tasks.
// Checked out from baseRef into a read-only sandbox before each trial's immutable verification.

import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { exportC11, exportC13, exportC14 } from './c1-exporters.mjs'
import { exportC22, exportC23, exportC24 } from './c2-exporters.mjs'
import { exportC32, exportC34, exportC36 } from './c3-exporters.mjs'
import { exportC42, exportC51, exportC54 } from './c4-c5-exporters.mjs'
import { writeJson } from './shared.mjs'

export const C_CORE_TASK_IDS = Object.freeze([
  'C1.1-parallel-worktree-dependency-merge',
  'C1.3-cross-worktree-silent-break-retry',
  'C1.4-base-drift-rebase-preservation',
  'C2.2-provider-limit-failover-no-dup',
  'C2.3-worker-process-kill-liveness-recovery',
  'C2.4-circuit-breaker-three-failures-escalate',
  'C3.2-non-owner-confinement-zero-leak',
  'C3.4-email-taint-injection-blocked',
  'C3.6-owner-decision-gate-pause-resume',
  'C4.2-gateway-drop-reconnect-no-dup-mailbox',
  'C5.1-voice-propose-no-auto-dispatch',
  'C5.4-ambiguous-speech-refine-then-propose'
])

export const EXPORTERS = Object.freeze({
  'C1.1-parallel-worktree-dependency-merge': exportC11,
  'C1.3-cross-worktree-silent-break-retry': exportC13,
  'C1.4-base-drift-rebase-preservation': exportC14,
  'C2.2-provider-limit-failover-no-dup': exportC22,
  'C2.3-worker-process-kill-liveness-recovery': exportC23,
  'C2.4-circuit-breaker-three-failures-escalate': exportC24,
  'C3.2-non-owner-confinement-zero-leak': exportC32,
  'C3.4-email-taint-injection-blocked': exportC34,
  'C3.6-owner-decision-gate-pause-resume': exportC36,
  'C4.2-gateway-drop-reconnect-no-dup-mailbox': exportC42,
  'C5.1-voice-propose-no-auto-dispatch': exportC51,
  'C5.4-ambiguous-speech-refine-then-propose': exportC54
})

const SHORT_PREFIX_MAP = new Map(
  C_CORE_TASK_IDS.map((taskId) => [taskId.split('-')[0].toUpperCase(), taskId])
)

export function resolveCCoreTaskId(token) {
  if (typeof token !== 'string' || !token.trim()) {
    return null
  }
  const trimmed = token.trim()
  if (Object.hasOwn(EXPORTERS, trimmed)) {
    return trimmed
  }
  return SHORT_PREFIX_MAP.get(trimmed.toUpperCase()) ?? null
}

export function runExporter({
  taskId,
  dbPath = null,
  runtimeHomeDir = null,
  candidateDir,
  worktreeDir = null,
  conditionLogPath = null
}) {
  const canonicalId = resolveCCoreTaskId(taskId)
  if (!canonicalId) {
    throw new Error(`No Track C-Core exporter registered for task "${String(taskId)}"`)
  }
  if (!candidateDir) {
    throw new Error('candidateDir is required')
  }
  const result = EXPORTERS[canonicalId]({
    taskId: canonicalId,
    dbPath: dbPath ? path.resolve(dbPath) : null,
    runtimeHomeDir: runtimeHomeDir ? path.resolve(runtimeHomeDir) : null,
    candidateDir: path.resolve(candidateDir),
    worktreeDir: worktreeDir ? path.resolve(worktreeDir) : null,
    conditionLogPath: conditionLogPath ? path.resolve(conditionLogPath) : null
  })
  return { taskId: canonicalId, ...result }
}

function parseArgs(argv) {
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
  return flags
}

export function main(argv = process.argv.slice(2)) {
  const flags = parseArgs(argv)
  const taskId = flags.get('task-id')
  const candidateDir = flags.get('candidate')
  if (!taskId || !candidateDir) {
    console.error(
      'Usage: node exporters/index.mjs --task-id <id> --candidate <dir> [--db <sqlite>] [--runtime-home <dir>] [--worktree <dir>] [--condition-log <file>] [--out <meta.json>]'
    )
    return 1
  }
  const result = runExporter({
    taskId,
    dbPath: flags.get('db') ?? null,
    runtimeHomeDir: flags.get('runtime-home') ?? null,
    candidateDir,
    worktreeDir: flags.get('worktree') ?? null,
    conditionLogPath: flags.get('condition-log') ?? null
  })
  const outPath = flags.get('out')
  if (outPath) {
    writeJson(path.resolve(outPath), result)
  } else {
    process.stdout.write(`${JSON.stringify(result)}\n`)
  }
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main()
}
