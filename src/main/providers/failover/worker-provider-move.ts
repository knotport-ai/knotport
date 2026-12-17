import { workerAgentPool } from '../../runtime/orchestration/workers/agent-slots/worker-agent-slots-runtime'
import type { OrchestrationDb } from '../../runtime/orchestration/db/orchestration-db'
import { moveSession, type MoveSessionResult } from './session-failover-actions'

const refused = (refusal: string): MoveSessionResult => ({ moved: false, staged: false, refusal })

/** Persist all dispatches sharing the session together. A partial match cannot move the session. */
function reserve(db: OrchestrationDb, ids: string[], from: string, target: string) {
  db.db.exec('SAVEPOINT worker_provider_move')
  try {
    const result = db.db
      .prepare(`UPDATE worker_dispatches
      SET start_options=json_set(start_options,'$.admissionAgent',?)
      WHERE dispatch_id IN (SELECT value FROM json_each(?))
        AND state IN ('starting','ready','start_unknown')
        AND COALESCE(json_extract(start_options,'$.admissionAgent'),json_extract(start_options,'$.agent'),?)=?
        AND dispatch_id IN (SELECT id FROM dispatch_contexts WHERE status IN ('pending','dispatched'))`)
      .run(target, JSON.stringify(ids), from, from)
    if (result.changes === ids.length) {
      return true
    }
    db.db.exec('ROLLBACK TO worker_provider_move')
    return false
  } catch (error) {
    db.db.exec('ROLLBACK TO worker_provider_move')
    throw error
  } finally {
    db.db.exec('RELEASE worker_provider_move')
  }
}

/** A provider change has one host reservation throughout, including while the switch waits for idle. */
export async function moveWithWorkerCapacity(
  ...args: Parameters<typeof moveSession>
): Promise<MoveSessionResult> {
  const [runtime, host, input, from, target, notice] = args
  if (input.role.kind !== 'worker') {
    return moveSession(...args)
  }
  const ids = [...new Set(input.role.dispatchIds)]
  const { slots, lifetime } = workerAgentPool(runtime)
  const db = runtime.getOrchestrationDb()
  const current = () =>
    !lifetime.aborted &&
    ids.every((id) => {
      const state = db.getWorkerDispatch(id)?.state
      return state === 'ready' || state === 'starting' || state === 'start_unknown'
    })
  await slots.refresh()
  if (!current()) {
    return { moved: false, retired: true }
  }
  const release = slots.reserveTransfer(ids, from, target, () => reserve(db, ids, from, target))
  if (!release) {
    return refused('The destination account has no available worker slot.')
  }
  // An abort can race the provider commit itself. Keep the destination reserved until
  // the switch has settled. A retired database must never be reopened here.
  let closed = false
  const detach = db.onClose(() => {
    closed = true
  })
  let provider: string | undefined
  let result: MoveSessionResult
  try {
    if (host.deps.store.getRecord(input.sessionId)?.provider !== from) {
      return refused('Worker changed before failover.')
    }
    result = await moveSession(runtime, host, { ...input, current }, from, target, notice)
  } finally {
    detach()
    // The session can commit before its journal work returns. A stop, a thrown error or
    // a missing record is not evidence of rollback. Only a confirmed source frees the target.
    let restored = false
    try {
      if (!closed) {
        provider = host.deps.store.getRecord(input.sessionId)?.provider
      }
      if (provider === from) {
        db.db
          .prepare(`UPDATE worker_dispatches SET start_options=CASE
          WHEN json_extract(start_options,'$.agent')=? THEN json_remove(start_options,'$.admissionAgent')
          ELSE json_set(start_options,'$.admissionAgent',?) END
          WHERE dispatch_id IN (SELECT value FROM json_each(?))
          AND json_extract(start_options,'$.admissionAgent')=?`)
          .run(from, from, JSON.stringify(ids), target)
        restored = true
      }
    } finally {
      release(!restored)
    }
  }
  if (!current()) {
    return { moved: provider === target || (provider === undefined && result.moved), retired: true }
  }
  if (provider === target) {
    return { moved: true }
  }
  return result.moved ? refused('The destination provider was not confirmed.') : result
}
