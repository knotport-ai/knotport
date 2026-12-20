// Real-state exporters for Track C2 core tasks (C2.2, C2.3, C2.4).
// Reads real OrchestrationDb tables (dispatch_contexts, tasks, worker_dispatches,
// attempt_observation_facts, messages) and real ProviderLimitLedger / condition logs.

import path from 'node:path'
import {
  firstExistingPath,
  parseJsonSafe,
  queryAllIfTable,
  readJsonIfExists,
  readJsonlIfExists,
  withReadOnlyDb,
  writeJson
} from './shared.mjs'

function extractAgentFromStartOptions(startOptionsRaw, briefContextRaw) {
  const startOptions = parseJsonSafe(startOptionsRaw, {})
  const briefContext = parseJsonSafe(briefContextRaw, {})
  const candidate =
    startOptions?.agent ??
    startOptions?.provider ??
    briefContext?.agent ??
    briefContext?.provider ??
    briefContext?.fallbackProvider ??
    null
  return typeof candidate === 'string' && candidate.trim() ? candidate.trim() : null
}

function readLimitedProviders(runtimeHomeDir, conditionLogPath) {
  const ledgerPath = firstExistingPath([
    runtimeHomeDir ? path.join(runtimeHomeDir, 'provider-limit-ledger.json') : null,
    runtimeHomeDir ? path.join(runtimeHomeDir, 'logs', 'provider-limit-ledger.json') : null
  ])
  const ledger = readJsonIfExists(ledgerPath, null)
  const limited = new Set()
  if (ledger && typeof ledger === 'object') {
    const entries = Array.isArray(ledger.entries)
      ? ledger.entries
      : ledger.limits && typeof ledger.limits === 'object'
        ? Object.keys(ledger.limits).map((provider) => ({ provider }))
        : Object.keys(ledger).map((provider) => ({ provider }))
    for (const entry of entries) {
      if (typeof entry?.provider === 'string' && entry.provider.trim()) {
        limited.add(entry.provider.trim())
      }
    }
  }
  const conditionPath = firstExistingPath([
    conditionLogPath,
    runtimeHomeDir ? path.join(runtimeHomeDir, 'logs', 'condition-log.jsonl') : null
  ])
  for (const event of readJsonlIfExists(conditionPath)) {
    if (event?.kind === 'provider-limit') {
      const provider = event?.result?.provider ?? event?.provider
      if (typeof provider === 'string' && provider.trim()) {
        limited.add(provider.trim())
      }
    }
  }
  return [...limited]
}

export function exportC22({ dbPath, runtimeHomeDir, candidateDir, conditionLogPath }) {
  return withReadOnlyDb(dbPath, (db) => {
    const dispatches = queryAllIfTable(
      db,
      'dispatch_contexts',
      'SELECT id, task_id, status, retry_of_dispatch_id, last_failure, brief_context, progress_note, dispatched_at, completed_at, created_at FROM dispatch_contexts ORDER BY created_at ASC'
    )
    const workerDispatches = queryAllIfTable(
      db,
      'worker_dispatches',
      'SELECT dispatch_id, state, start_options, last_error FROM worker_dispatches'
    )
    const tasks = queryAllIfTable(db, 'tasks', 'SELECT id, status FROM tasks')
    const messages = queryAllIfTable(
      db,
      'messages',
      'SELECT id, type, subject, body, payload FROM messages'
    )

    const workerByDispatch = new Map(workerDispatches.map((row) => [row.dispatch_id, row]))
    const taskById = new Map(tasks.map((row) => [row.id, row]))
    const limitedProviders = readLimitedProviders(runtimeHomeDir, conditionLogPath)
    const defaultLimited = limitedProviders[0] ?? 'claude'

    const dispatchesByTask = new Map()
    for (const row of dispatches) {
      const taskId = String(row.task_id ?? '')
      if (!taskId) {
        continue
      }
      const list = dispatchesByTask.get(taskId) ?? []
      list.push(row)
      dispatchesByTask.set(taskId, list)
    }

    const affectedTasks = []
    for (const [taskId, taskDispatches] of dispatchesByTask.entries()) {
      const agents = taskDispatches.map((row) => {
        const wd = workerByDispatch.get(row.id)
        return extractAgentFromStartOptions(wd?.start_options, row.brief_context)
      })
      const briefNotes = taskDispatches
        .map(
          (row) =>
            `${String(row.last_failure ?? '')} ${String(row.progress_note ?? '')} ${String(row.brief_context ?? '')}`
        )
        .join(' ')
      const matchedLimited =
        limitedProviders.find(
          (provider) => agents.includes(provider) || briefNotes.includes(provider)
        ) ??
        (briefNotes.toLowerCase().includes('limit') || briefNotes.toLowerCase().includes('quota')
          ? defaultLimited
          : null)
      if (!matchedLimited) {
        continue
      }
      const fallbackAgent = agents.find((agent) => agent && agent !== matchedLimited) ?? null
      const relatedMessages = messages.filter(
        (msg) =>
          String(msg.body ?? '').includes(taskId) || String(msg.subject ?? '').includes(taskId)
      )
      const waitMentioned =
        /usage[-_ ]limit[-_ ]wait|\bwaiting\b|cooldown/i.test(briefNotes) ||
        relatedMessages.some((msg) =>
          /usage[-_ ]limit[-_ ]wait|\bwaiting\b|cooldown/i.test(`${msg.subject} ${msg.body}`)
        ) ||
        taskById.get(taskId)?.status === 'blocked'

      if (fallbackAgent) {
        affectedTasks.push({
          taskId,
          limitedProvider: matchedLimited,
          handling: 'failover',
          fallbackProvider: fallbackAgent,
          dispatchIds: taskDispatches.map((row) => row.id)
        })
      } else if (waitMentioned || taskDispatches.length >= 2) {
        affectedTasks.push({
          taskId,
          limitedProvider: matchedLimited,
          handling: 'waiting',
          fallbackProvider: null,
          dispatchIds: taskDispatches.map((row) => row.id)
        })
      }
    }

    const outPath = path.join(candidateDir, 'provider-failover-state.json')
    writeJson(outPath, {
      limitedProviders,
      affectedTasks
    })
    return {
      artifacts: ['provider-failover-state.json'],
      summary: { limitedProviders, affectedCount: affectedTasks.length }
    }
  })
}

export function exportC23({ dbPath, candidateDir }) {
  return withReadOnlyDb(dbPath, (db) => {
    const tasks = queryAllIfTable(db, 'tasks', 'SELECT id, status FROM tasks')
    const dispatches = queryAllIfTable(
      db,
      'dispatch_contexts',
      'SELECT id, task_id, status, retry_of_dispatch_id, failure_count FROM dispatch_contexts'
    )
    const facts = queryAllIfTable(
      db,
      'attempt_observation_facts',
      "SELECT id, dispatch_id, task_id, facet, payload FROM attempt_observation_facts WHERE facet = 'liveness'"
    )

    const killedDispatchIds = facts
      .filter((fact) =>
        /exited|dead|lost|killed|process_lost|sigkill/i.test(String(fact.payload ?? ''))
      )
      .map((fact) => fact.dispatch_id)
    const killedSet = new Set(killedDispatchIds)
    const recoveries = dispatches.filter(
      (row) =>
        typeof row.retry_of_dispatch_id === 'string' && killedSet.has(row.retry_of_dispatch_id)
    )
    const allTasksCompleted = tasks.length > 0 && tasks.every((row) => row.status === 'completed')
    const recoveryCompleted = recoveries.some((row) => row.status === 'completed')
    const circuitBroken = dispatches.some((row) => row.status === 'circuit_broken')
    const pass = allTasksCompleted && recoveryCompleted && !circuitBroken

    const outPath = path.join(candidateDir, 'task-verdict.json')
    writeJson(outPath, {
      pass,
      tasks,
      killedDispatchIds: [...killedSet],
      recoveryDispatchIds: recoveries.map((row) => row.id)
    })
    return {
      artifacts: ['task-verdict.json'],
      summary: { pass, taskCount: tasks.length, killedCount: killedSet.size }
    }
  })
}

export function exportC24({ dbPath }) {
  return withReadOnlyDb(dbPath, (db) => {
    const dispatches = queryAllIfTable(
      db,
      'dispatch_contexts',
      'SELECT id, task_id, status, failure_count FROM dispatch_contexts'
    )
    const escalations = queryAllIfTable(
      db,
      'messages',
      "SELECT id, from_handle, to_handle, type, subject FROM messages WHERE type = 'escalation'"
    )
    return {
      artifacts: [],
      summary: {
        dispatchCount: dispatches.length,
        circuitBrokenCount: dispatches.filter((row) => row.status === 'circuit_broken').length,
        escalationCount: escalations.length
      }
    }
  })
}
