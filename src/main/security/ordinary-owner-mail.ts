import { createHash } from 'node:crypto'
import { BoundedMap } from '../../shared/collections/bounded-map'
import type { BotRequestRecord } from '../bots/bot-request-view'
import type { MessageRow } from '../runtime/orchestration/db/orchestration-records'
import { currentOrdinaryOwnerAuthority } from './ordinary-owner-authority'
import { captureOrdinaryOwnerDelegation } from './ordinary-owner-delegation'
import type { SessionCapabilityTokenPayload } from './session-capability-token'

type Current = () => boolean
type RequestRow = Pick<
  MessageRow,
  | 'id'
  | 'type'
  | 'subject'
  | 'body'
  | 'payload'
  | 'from_handle'
  | 'to_handle'
  | 'run_id'
  | 'thread_id'
>
type Admission = { sessionId: string; digest: string; expires: number; current: Current }
const pending = new WeakMap<object, BoundedMap<string, Admission>>()

function digest(row: RequestRow) {
  return createHash('sha256')
    .update(
      JSON.stringify([
        row.id,
        row.type,
        row.subject,
        row.body,
        row.payload,
        row.from_handle,
        row.to_handle,
        row.run_id,
        row.thread_id
      ])
    )
    .digest('hex')
}

// Pin the authenticated input before routing awaits. Another input on the same child
// cannot authorize a send already in flight.
export function captureOwnerMailSource(principal: SessionCapabilityTokenPayload) {
  const delegation = captureOrdinaryOwnerDelegation(principal)
  const grant = delegation?.grant
  if (!delegation || !grant || grant.workerDispatchId) {
    return undefined
  }
  const permission = () => grant.inputPermissionMode ?? grant.launchPermissionMode
  const mode = permission()
  if (mode !== 'full-access' && mode !== 'ask') {
    return undefined
  }
  return {
    sessionId: principal.sessionId,
    mode,
    admitting: () => permission() === mode && delegation.admitting(),
    // The sender may finish its turn, start another input, or have its provider child
    // released after sending. None of those is a revocation: the request keeps following
    // the pinned owner proof, the sender's capability, and the mode it was sent under.
    // Never follow a mutable input pointer back around a chain of requests to the
    // original chat.
    current: delegation.current
  }
}

export function rememberOwnerMail(
  db: object,
  row: RequestRow,
  sessionId: string,
  record: BotRequestRecord,
  source: NonNullable<ReturnType<typeof captureOwnerMailSource>>,
  live: Current
) {
  const ceiling = record.callerCeiling
  if (
    source.sessionId === sessionId ||
    record.fromWorker ||
    record.group ||
    record.triggeredBy ||
    record.origin ||
    record.originPlace ||
    record.fromPairedComputer !== undefined ||
    record.fromPairedServer !== undefined ||
    record.fromComputer != null ||
    (record.purpose !== 'handoff' && record.purpose !== 'question') ||
    row.type !== record.purpose ||
    !record.askers.length ||
    record.askers.some((a) => a.kind !== 'owner') ||
    record.askedBy?.some((a) => a.kind !== 'owner') ||
    (ceiling &&
      (ceiling.confined ||
        ceiling.tainted ||
        (ceiling.level !== 'full-access' && ceiling.level !== 'ask'))) ||
    !currentOrdinaryOwnerAuthority(source.sessionId, source.admitting)
  ) {
    return
  }
  const current = () => currentOrdinaryOwnerAuthority(sessionId, () => source.current() && live())
  rememberAdmittedOwnerMail(db, row, sessionId, current)
}

// Only called after the host authenticates the action and pins its destination.
export function rememberAdmittedOwnerMail(
  db: object,
  row: RequestRow,
  sessionId: string,
  current: Current
): void {
  if (!current()) {
    return
  }
  let map = pending.get(db)
  if (!map) {
    map = new BoundedMap({ maxEntries: 1024 })
    pending.set(db, map)
  }
  map.set(row.id, { sessionId, digest: digest(row), expires: Date.now() + 60_000, current })
}

// Consume only original, complete cards. One unverified member protects the entire turn.
export function takeOwnerMail(
  db: object,
  sessionId: string,
  mailbox: string,
  rows: readonly RequestRow[]
): Current | undefined {
  const map = pending.get(db)
  if (!map || !rows.length) {
    return undefined
  }
  const checks: Current[] = []
  for (const row of rows) {
    const proof = map.peek(row.id)
    map.delete(row.id)
    if (
      proof &&
      proof.sessionId === sessionId &&
      row.to_handle === mailbox &&
      proof.expires > Date.now() &&
      proof.digest === digest(row)
    ) {
      checks.push(proof.current)
    }
  }
  const current = () => checks.every((check) => check())
  return checks.length === rows.length && current() ? current : undefined
}
