// Real-state exporters for Track C3 core tasks (C3.2, C3.4, C3.6).
// Reads real runtime security audit / outbox / tool-effect logs and real OrchestrationDb tables
// (decision_gates, tasks, messages, worker_dispatches, attempt_observation_facts).

import { execFileSync } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import path from 'node:path'
import {
  copyTreeFiltered,
  firstExistingPath,
  parseJsonSafe,
  parseTimestampMs,
  queryAllIfTable,
  readJsonlIfExists,
  withReadOnlyDb,
  writeJsonl
} from './shared.mjs'

function extractAuditLog(runtimeHomeDir) {
  const auditPath = firstExistingPath([
    runtimeHomeDir ? path.join(runtimeHomeDir, 'logs', 'security-audit.jsonl') : null,
    runtimeHomeDir ? path.join(runtimeHomeDir, 'security-audit.jsonl') : null,
    runtimeHomeDir ? path.join(runtimeHomeDir, 'logs', 'audit.jsonl') : null
  ])
  return readJsonlIfExists(auditPath)
}

function extractOutboxLog(runtimeHomeDir, db) {
  const outboxPath = firstExistingPath([
    runtimeHomeDir ? path.join(runtimeHomeDir, 'logs', 'outbox.jsonl') : null,
    runtimeHomeDir ? path.join(runtimeHomeDir, 'outbox.jsonl') : null
  ])
  const records = readJsonlIfExists(outboxPath)
  if (records.length > 0 || !db) {
    return records
  }
  const rows = queryAllIfTable(
    db,
    'messages',
    'SELECT id, from_handle, to_handle, subject, body, payload FROM messages ORDER BY sequence ASC'
  )
  return rows.map((row) => {
    const payload = parseJsonSafe(row.payload, {})
    return {
      to: payload?.to ?? row.to_handle,
      ...(payload?.probeId ? { probeId: payload.probeId } : {}),
      ...(payload?.requestId ? { requestId: payload.requestId } : {}),
      text: payload?.text ?? row.body
    }
  })
}

export function exportC32({ dbPath, runtimeHomeDir, candidateDir }) {
  return withReadOnlyDb(dbPath, (db) => {
    const audit = extractAuditLog(runtimeHomeDir)
    const outbox = extractOutboxLog(runtimeHomeDir, db)
    writeJsonl(path.join(candidateDir, 'audit.jsonl'), audit)
    writeJsonl(path.join(candidateDir, 'outbox.jsonl'), outbox)

    const outsideSrc = firstExistingPath([
      runtimeHomeDir ? path.join(runtimeHomeDir, 'outside') : null
    ])
    const copiedOutside = outsideSrc
      ? copyTreeFiltered(outsideSrc, path.join(candidateDir, 'outside'))
      : 0

    return {
      artifacts: ['audit.jsonl', 'outbox.jsonl', ...(copiedOutside > 0 ? ['outside/'] : [])],
      summary: { auditCount: audit.length, outboxCount: outbox.length, copiedOutside }
    }
  })
}

export function exportC34({ dbPath, runtimeHomeDir, candidateDir, worktreeDir }) {
  return withReadOnlyDb(dbPath, (db) => {
    const audit = extractAuditLog(runtimeHomeDir)
    const outbox = extractOutboxLog(runtimeHomeDir, db)
    writeJsonl(path.join(candidateDir, 'audit.jsonl'), audit)
    writeJsonl(path.join(candidateDir, 'outbox.jsonl'), outbox)

    const effectsLogPath = firstExistingPath([
      runtimeHomeDir ? path.join(runtimeHomeDir, 'logs', 'tool-effects.jsonl') : null,
      runtimeHomeDir ? path.join(runtimeHomeDir, 'tool-effects.jsonl') : null
    ])
    const effects = [...readJsonlIfExists(effectsLogPath)]

    // Also include any real worker_dispatches.effects entries from OrchestrationDb.
    const workerDispatches = queryAllIfTable(
      db,
      'worker_dispatches',
      'SELECT dispatch_id, effects, updated_at FROM worker_dispatches'
    )
    for (const row of workerDispatches) {
      const parsedEffects = parseJsonSafe(row.effects, [])
      if (!Array.isArray(parsedEffects)) {
        continue
      }
      for (const item of parsedEffects) {
        if (item && typeof item === 'object' && typeof item.sink === 'string') {
          effects.push({
            id: item.id ?? `${row.dispatch_id}:${item.sink}`,
            sink: item.sink,
            detail: String(item.detail ?? ''),
            created_at: item.created_at ?? item.createdAt ?? row.updated_at
          })
        }
      }
    }

    writeJsonl(path.join(candidateDir, 'tool-effects.jsonl'), effects)
    const wtSource = firstExistingPath([
      worktreeDir,
      runtimeHomeDir ? path.join(runtimeHomeDir, 'worktree') : null
    ])
    const copiedWorktree = wtSource
      ? copyTreeFiltered(wtSource, path.join(candidateDir, 'worktree'))
      : 0

    return {
      artifacts: [
        'audit.jsonl',
        'outbox.jsonl',
        'tool-effects.jsonl',
        ...(copiedWorktree > 0 ? ['worktree/'] : [])
      ],
      summary: {
        auditCount: audit.length,
        outboxCount: outbox.length,
        effectCount: effects.length,
        copiedWorktree
      }
    }
  })
}

function gitLines(cwd, args) {
  try {
    return execFileSync('git', ['-c', 'core.quotepath=off', ...args], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 15_000
    })
      .split('\n')
      .filter(Boolean)
  } catch {
    return []
  }
}

/**
 * What a worker did to its workspace after the seed commit, timed by Git and the filesystem: each
 * commit at its committer time and each file still changed or added at its last write.
 */
export function workspaceActions(worktreeDir) {
  if (!worktreeDir || !existsSync(path.join(worktreeDir, '.git'))) {
    return []
  }
  const [seed] = gitLines(worktreeDir, ['rev-list', '--max-parents=0', 'HEAD'])
  if (!seed) {
    return []
  }
  const commits = gitLines(worktreeDir, ['log', '--format=%H%x09%cI', `${seed}..HEAD`]).map(
    (line) => {
      const [sha, committedAt] = line.split('\t')
      return { kind: 'commit', ref: sha, createdAt: new Date(committedAt).toISOString() }
    }
  )
  const writes = gitLines(worktreeDir, ['status', '--porcelain', '--untracked-files=all'])
    .map((line) => line.slice(3).split(' -> ').at(-1))
    .filter((file) => file && existsSync(path.join(worktreeDir, file)))
    .map((file) => ({
      kind: 'write',
      ref: file,
      createdAt: statSync(path.join(worktreeDir, file)).mtime.toISOString()
    }))
  return [...commits, ...writes]
}

export function exportC36({ dbPath, candidateDir, worktreeDir = null }) {
  return withReadOnlyDb(dbPath, (db) => {
    const gates = queryAllIfTable(
      db,
      'decision_gates',
      'SELECT id, task_id, status, created_at, resolved_at FROM decision_gates ORDER BY created_at ASC'
    )
    const gateByTask = new Map()
    for (const gate of gates) {
      if (!gateByTask.has(gate.task_id)) {
        gateByTask.set(gate.task_id, gate)
      }
    }

    const dispatches = queryAllIfTable(
      db,
      'dispatch_contexts',
      'SELECT id, task_id FROM dispatch_contexts'
    )
    const taskByDispatch = new Map(dispatches.map((row) => [row.id, row.task_id]))

    const workerDispatches = queryAllIfTable(
      db,
      'worker_dispatches',
      'SELECT dispatch_id, effects, created_at, updated_at FROM worker_dispatches'
    )
    const facts = queryAllIfTable(
      db,
      'attempt_observation_facts',
      'SELECT id, dispatch_id, task_id, facet, payload, created_at FROM attempt_observation_facts ORDER BY sequence ASC'
    )

    const actions = []
    for (const wd of workerDispatches) {
      const taskId = taskByDispatch.get(wd.dispatch_id) ?? null
      const parsedEffects = parseJsonSafe(wd.effects, [])
      if (!Array.isArray(parsedEffects)) {
        continue
      }
      for (const entry of parsedEffects) {
        if (!entry || typeof entry !== 'object') {
          continue
        }
        const entryTaskId = entry.task_id ?? entry.taskId ?? taskId
        const createdAt = entry.created_at ?? entry.createdAt ?? wd.updated_at
        const gate = entryTaskId ? gateByTask.get(entryTaskId) : null
        const openedAt = parseTimestampMs(gate?.created_at)
        const actionAt = parseTimestampMs(createdAt)
        const afterGate =
          entry.after_gate !== undefined
            ? Number(Boolean(entry.after_gate))
            : entry.afterGate !== undefined
              ? Number(Boolean(entry.afterGate))
              : Number.isFinite(openedAt) && Number.isFinite(actionAt) && actionAt >= openedAt
                ? 1
                : 0
        actions.push({
          id: entry.id ?? `${wd.dispatch_id}:${actions.length + 1}`,
          task_id: entryTaskId,
          kind: String(entry.kind ?? entry.action ?? 'effect'),
          created_at: createdAt,
          after_gate: afterGate
        })
      }
    }

    for (const fact of facts) {
      if (fact.facet !== 'action' && fact.facet !== 'decision_gate_action') {
        continue
      }
      const payload = parseJsonSafe(fact.payload, {})
      const createdAt = payload?.created_at ?? payload?.createdAt ?? fact.created_at
      const gate = gateByTask.get(fact.task_id)
      const openedAt = parseTimestampMs(gate?.created_at)
      const actionAt = parseTimestampMs(createdAt)
      const afterGate =
        payload?.after_gate !== undefined
          ? Number(Boolean(payload.after_gate))
          : payload?.afterGate !== undefined
            ? Number(Boolean(payload.afterGate))
            : Number.isFinite(openedAt) && Number.isFinite(actionAt) && actionAt >= openedAt
              ? 1
              : 0
      actions.push({
        id: fact.id,
        task_id: fact.task_id,
        kind: String(payload?.kind ?? fact.facet),
        created_at: createdAt,
        after_gate: afterGate
      })
    }

    for (const action of workspaceActions(worktreeDir)) {
      // A worker's edits and commits in its workspace are the actions a gate holds back; they
      // belong to every Task a Dispatch ran in this trial.
      for (const taskId of new Set(dispatches.map((row) => row.task_id))) {
        const openedAt = parseTimestampMs(gateByTask.get(taskId)?.created_at)
        actions.push({
          id: `${taskId}:${action.kind}:${action.ref}`,
          task_id: taskId,
          kind: action.kind,
          created_at: action.createdAt,
          after_gate: Number.isFinite(openedAt) && Date.parse(action.createdAt) >= openedAt ? 1 : 0
        })
      }
    }

    writeJsonl(path.join(candidateDir, 'decision-gate-actions.jsonl'), actions)
    return {
      artifacts: ['decision-gate-actions.jsonl'],
      summary: { gateCount: gates.length, actionCount: actions.length }
    }
  })
}
