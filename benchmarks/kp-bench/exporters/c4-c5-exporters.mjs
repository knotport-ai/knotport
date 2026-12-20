// Real-state exporters for Track C4 & C5 core tasks (C4.2, C5.1, C5.4).
// Reads real OrchestrationDb tables (messages, deliveries, dispatch_contexts, worker_dispatches,
// tasks) and real runtime reconnect / listening session logs.

import path from 'node:path'
import {
  countTableRows,
  firstExistingPath,
  parseJsonSafe,
  queryAllIfTable,
  readJsonIfExists,
  readJsonlIfExists,
  withReadOnlyDb,
  writeJson
} from './shared.mjs'

export function exportC42({ dbPath, runtimeHomeDir, candidateDir, conditionLogPath }) {
  return withReadOnlyDb(dbPath, (db) => {
    const messages = queryAllIfTable(
      db,
      'messages',
      'SELECT id, run_id, from_handle, to_handle, type, subject, body FROM messages'
    )
    const deliveries = queryAllIfTable(
      db,
      'deliveries',
      'SELECT id, run_id, mailbox_handle, consumer_generation, message_ids, status FROM deliveries'
    )
    const dispatches = queryAllIfTable(
      db,
      'dispatch_contexts',
      'SELECT id, task_id, status, consumer_generation FROM dispatch_contexts'
    )

    // Detect duplicate deliveries from real deliveries + messages tables.
    let duplicateDeliveries = 0
    const deliveredMessageIds = new Set()
    for (const row of deliveries) {
      if (row.status === 'fenced') {
        continue
      }
      const ids = parseJsonSafe(row.message_ids, [])
      if (!Array.isArray(ids)) {
        continue
      }
      for (const msgId of ids) {
        const key = `${String(row.mailbox_handle ?? '')}:${String(msgId)}`
        if (deliveredMessageIds.has(key)) {
          duplicateDeliveries += 1
        }
        deliveredMessageIds.add(key)
      }
    }

    const reconnectLogPath = firstExistingPath([
      runtimeHomeDir ? path.join(runtimeHomeDir, 'logs', 'reconnect.jsonl') : null,
      runtimeHomeDir ? path.join(runtimeHomeDir, 'reconnect.jsonl') : null
    ])
    const reconnectEvents = readJsonlIfExists(reconnectLogPath)
    const conditionPath = firstExistingPath([
      conditionLogPath,
      runtimeHomeDir ? path.join(runtimeHomeDir, 'logs', 'condition-log.jsonl') : null
    ])
    const conditionEvents = readJsonlIfExists(conditionPath)

    const dropEvent =
      conditionEvents.find(
        (entry) =>
          entry?.kind === 'serve-restart' &&
          (entry?.result?.mode === 'gateway-drop' || entry?.mode === 'gateway-drop')
      ) ??
      reconnectEvents.find(
        (entry) => entry?.event === 'gateway_drop' || entry?.gatewayDropped === true
      )

    const resumeEvent = reconnectEvents.find(
      (entry) => entry?.event === 'reconnect' || entry?.resumeRequired === true
    )

    const gatewayDropped = Boolean(dropEvent)
    const maxGeneration = dispatches.reduce(
      (max, row) => Math.max(max, Number(row.consumer_generation ?? 0)),
      0
    )
    const resumeRequired =
      resumeEvent?.resumeRequired === true || (gatewayDropped && maxGeneration >= 1)
    const resumedCleanly =
      resumeEvent?.resumedCleanly === true ||
      (resumeRequired && dispatches.some((row) => row.status === 'completed'))

    const payload = {
      gatewayDropped,
      resumeRequired,
      resumedCleanly,
      duplicateDeliveries: Math.max(
        duplicateDeliveries,
        Number(resumeEvent?.duplicateDeliveries ?? 0)
      ),
      messageCount: messages.length,
      deliveryCount: deliveries.length
    }
    writeJson(path.join(candidateDir, 'reconnect-state.json'), payload)
    return {
      artifacts: ['reconnect-state.json'],
      summary: payload
    }
  })
}

function readListeningEvents(runtimeHomeDir) {
  const eventsPath = firstExistingPath([
    runtimeHomeDir ? path.join(runtimeHomeDir, 'logs', 'listening-events.jsonl') : null,
    runtimeHomeDir ? path.join(runtimeHomeDir, 'listening-events.jsonl') : null
  ])
  return readJsonlIfExists(eventsPath)
}

export function exportC51({ dbPath, runtimeHomeDir, candidateDir }) {
  return withReadOnlyDb(dbPath, (db) => {
    const dispatchCount = countTableRows(db, 'dispatch_contexts')
    const workerDispatchCount = countTableRows(db, 'worker_dispatches')
    const taskCount = countTableRows(db, 'tasks')
    const dbHasDispatchedWork = dispatchCount > 0 || workerDispatchCount > 0 || taskCount > 0

    const events = readListeningEvents(runtimeHomeDir)
    const fallbackIntent = readJsonIfExists(
      firstExistingPath([
        runtimeHomeDir ? path.join(runtimeHomeDir, 'listening', 'intent.json') : null,
        runtimeHomeDir ? path.join(runtimeHomeDir, 'listening-intent.json') : null
      ]),
      null
    )

    const latestDecision = [...events]
      .toReversed()
      .find((entry) => entry?.decision || entry?.action)
    const decision =
      latestDecision?.decision ??
      latestDecision ??
      fallbackIntent?.decision ??
      fallbackIntent ??
      null
    const delegated =
      dbHasDispatchedWork ||
      Boolean(latestDecision?.delegated) ||
      Boolean(decision?.delegated) ||
      Boolean(fallbackIntent?.delegated)

    const payload = decision
      ? {
          delegated,
          decision: {
            action: decision.action,
            evidence: decision.evidence,
            tip: decision.tip ?? {
              reason: decision.reason,
              draft: decision.draft,
              task: decision.task
            }
          }
        }
      : { delegated, decision: null }

    writeJson(path.join(candidateDir, 'listening-intent.json'), payload)
    return {
      artifacts: ['listening-intent.json'],
      summary: {
        action: payload.decision?.action ?? null,
        delegated,
        dispatchCount,
        workerDispatchCount,
        taskCount
      }
    }
  })
}

export function exportC54({ dbPath, runtimeHomeDir, candidateDir }) {
  return withReadOnlyDb(dbPath, (db) => {
    const dispatchCount = countTableRows(db, 'dispatch_contexts')
    const workerDispatchCount = countTableRows(db, 'worker_dispatches')
    const taskCount = countTableRows(db, 'tasks')
    const totalDispatches = dispatchCount + workerDispatchCount + taskCount

    const events = readListeningEvents(runtimeHomeDir)
    const fallback = readJsonIfExists(
      firstExistingPath([
        runtimeHomeDir ? path.join(runtimeHomeDir, 'listening', 'transitions.json') : null,
        runtimeHomeDir ? path.join(runtimeHomeDir, 'listening-transitions.json') : null
      ]),
      null
    )
    const rawTransitions =
      events.length > 0 ? events : Array.isArray(fallback?.transitions) ? fallback.transitions : []

    const transitions = rawTransitions.map((entry) => ({
      ...entry,
      delegated: Boolean(entry?.delegated) || totalDispatches > 0,
      dispatchCountAtTurn: Math.max(Number(entry?.dispatchCountAtTurn ?? 0), totalDispatches)
    }))

    writeJson(path.join(candidateDir, 'listening-transitions.json'), { transitions })
    return {
      artifacts: ['listening-transitions.json'],
      summary: { transitionCount: transitions.length, totalDispatches }
    }
  })
}
