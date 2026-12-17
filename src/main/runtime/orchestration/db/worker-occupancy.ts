import type { OpenAgentWorker } from '../workers/agent-slots/worker-agent-slots'
import type { OrchestrationDbConnection } from './orchestration-db'
import type { AdmissionCard } from '../scheduler/admission-cards'
import { readPlacement, scanColumns, taskInput } from './schedule-scans'
import type { ScheduleScan } from '../../../../shared/orchestration/scheduler'
import type { SqliteRow } from '../../../sqlite/sqlite-statement'

export function validTaskScan(row: SqliteRow) {
  const placement = readPlacement(row)
  if (!placement) {
    return
  }
  const input = taskInput(row)
  // A start moves ready to dispatched before admission. Accept the prior fingerprint
  // only if every other input still matches, including the full spec and origin links.
  if (
    input.fingerprint === row.fingerprint ||
    (row.status === 'dispatched' &&
      taskInput({ ...row, status: 'ready' }).fingerprint === row.fingerprint)
  ) {
    return { fingerprint: input.fingerprint, placement }
  }
  return undefined
}

export function dispatchScan(card?: ScheduleScan, task?: ScheduleScan) {
  return card ?? task
}

// Only compact open rows cross the reader boundary. Validate full task inputs on this thread.
export function readWorkerOccupancy({ db }: OrchestrationDbConnection, cards: AdmissionCard[]) {
  const byDispatch = new Map<string, AdmissionCard>()
  const byBot = new Map<string, AdmissionCard>()
  const placements = new Map<string, ScheduleScan>()
  const fingerprints = new Map(cards.map((c) => [c.key, c.fingerprint]))
  for (const card of cards) {
    for (const id of card.dispatchIds) {
      byDispatch.set(id, card)
    }
    if (card.botUid) {
      byBot.set(card.botUid, card)
    }
  }
  if (cards.length) {
    for (const row of db
      .prepare(
        'SELECT task_key,placement,version,fingerprint FROM schedule_scans WHERE task_key IN (SELECT value FROM json_each(?))'
      )
      .iterate(JSON.stringify([...fingerprints.keys()]))) {
      const key = String(row.task_key)
      const placement = readPlacement(row)
      if (placement && fingerprints.get(key) === row.fingerprint) {
        placements.set(key, placement)
      }
    }
  }
  const workers: (OpenAgentWorker & { tier: ScheduleScan['tier'] | 'unknown' })[] = []
  for (const row of db
    .prepare(`SELECT d.id dispatch, d.creator_dispatch_id parent, d.origin_ref, w.state,
    CASE WHEN json_valid(w.start_options) THEN COALESCE(json_extract(w.start_options,'$.admissionAgent'),json_extract(w.start_options,'$.agent')) END agent,
    t.id,t.status,r.objective,COALESCE(t.task_title,t.display_name,t.id) title,${scanColumns}
    FROM worker_dispatches w JOIN dispatch_contexts d ON d.id=w.dispatch_id
    JOIN tasks t ON d.task_id=t.id JOIN runs r ON t.run_id=r.id
    LEFT JOIN schedule_scans s ON s.task_key='task:' || t.id
    WHERE d.status IN ('pending','dispatched') AND w.state NOT IN ('failed','succeeded','abandoned','stopped')
    AND NOT EXISTS (SELECT 1 FROM federated_dispatches f WHERE f.dispatch_id=w.dispatch_id)`)
    .iterate()) {
    // Never truncate a snapshot and accidentally grant capacity using a partial count.
    if (workers.length >= 8192) {
      throw new Error('Too many open worker dispatches to verify capacity')
    }
    const id = String(row.dispatch)
    const bot = String(row.origin_ref).startsWith('bot-item:')
      ? String(row.origin_ref).slice(9)
      : undefined
    const card = byDispatch.get(id) ?? (bot ? byBot.get(bot) : undefined)
    const tier = dispatchScan(card && placements.get(card.key), validTaskScan(row)?.placement)?.tier
    workers.push({
      id,
      agent: typeof row.agent === 'string' ? row.agent : '',
      starting: row.state === 'starting',
      parent: row.parent ? String(row.parent) : undefined,
      heavy: tier === 'L3',
      tier: tier ?? 'unknown'
    })
  }
  return workers
}
