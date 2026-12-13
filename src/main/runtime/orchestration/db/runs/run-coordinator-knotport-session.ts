import { knotportSessionAddressSql } from '../knotport-session-address-sql'
import type { KnotportSessionId } from '../../../../../shared/agent-session/identity/knotport-session-address'
import type { RunRow } from '../orchestration-records'

type RunCoordinatorKnotportSessionFields = Pick<
  RunRow,
  | 'coordinator_knotport_session_id'
  | 'coordinator_knotport_session_id_generation'
  | 'consumer_generation'
>

/** Count a coordinator session id only at its stamped consumer generation; older writers bump generation without clearing it. */
export function currentRunCoordinatorKnotportSessionId(
  run: RunCoordinatorKnotportSessionFields
): KnotportSessionId | null {
  return run.coordinator_knotport_session_id_generation === run.consumer_generation
    ? run.coordinator_knotport_session_id
    : null
}

/** The same rule in SQL, for a `runs` row named `row` (a table name, alias, or `NEW`). */
export function currentRunCoordinatorKnotportSessionIdSql(row: string): string {
  return `(CASE WHEN ${row}.coordinator_knotport_session_id_generation = ${row}.consumer_generation
    THEN ${row}.coordinator_knotport_session_id END)`
}

/** The coordinator's `knotport_session_id:<id>` address in SQL; NULL when it has no current Knotport session id. */
export function currentRunCoordinatorSessionAddressSql(row: string): string {
  return knotportSessionAddressSql(currentRunCoordinatorKnotportSessionIdSql(row))
}
