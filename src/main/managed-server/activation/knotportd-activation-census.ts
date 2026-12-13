/** Which census an activation may plan on, and when it asks the candidate which daemons are alive. */
import type { KnotportdDeployOptions } from '../install/knotportd-remote-deploy'
import type { KnotportdActivationRecord } from './knotportd-activation-record'
import { planKnotportdUpdate, type KnotportdUpdateForce } from './knotportd-update-plan'
import {
  isAnsweredKnotportdTerminalCensus,
  type KnotportdTerminalCensus,
  UNVERIFIABLE_KNOTPORTD_TERMINAL_CENSUS
} from '../../../shared/remote-runtime/knotportd-lifecycle/knotportd-terminal-census'
import {
  censusNeedsHostDaemonProtocols,
  CURRENT_KNOTPORTD_DAEMON_PROTOCOL
} from './knotportd-daemon-protocol-crossing'

export type KnotportdUpdatePlan = ReturnType<typeof planKnotportdUpdate>

export function countedLockedRecord(
  options: Pick<KnotportdDeployOptions, 'censusRecord'>,
  record: KnotportdActivationRecord
): boolean {
  const counted = options.censusRecord
  return (
    !counted || (counted.active === record.active && counted.activatedAt === record.activatedAt)
  )
}

/** A census of another incumbent cannot authorize stopping this one. */
export function censusForLockedRecord(
  options: Pick<KnotportdDeployOptions, 'censusRecord' | 'census'>,
  record: KnotportdActivationRecord
): KnotportdTerminalCensus {
  return countedLockedRecord(options, record)
    ? options.census
    : UNVERIFIABLE_KNOTPORTD_TERMINAL_CENSUS
}

/** Old hosts cannot name mixed generations, nor a dead daemon count sessions; the candidate can. */
export function asksCandidateForLiveDaemons(
  census: KnotportdTerminalCensus,
  force: KnotportdUpdateForce | undefined
): boolean {
  // Only full force probes an uncounted census: a failed probe must not mark a deferred host incompatible.
  return (
    censusNeedsHostDaemonProtocols(census) ||
    // A stopped incumbent leaves only daemons to rule out, and only the candidate can (#52171).
    census.incumbentStopped === true ||
    (force === true && census.liveSessions === null && isAnsweredKnotportdTerminalCensus(census))
  )
}

/** Whether a deferral may still clear once the candidate names the live daemons. */
export function awaitsCandidateDaemonProbe(
  census: KnotportdTerminalCensus,
  plan: KnotportdUpdatePlan,
  asksCandidate: boolean
): boolean {
  return (
    asksCandidate &&
    plan.action === 'defer' &&
    (plan.code === 'knotportd_update_daemon_protocol_unverifiable' ||
      census.incumbentStopped === true)
  )
}

export function knotportdUpdatePlanner(
  record: KnotportdActivationRecord,
  candidateVersion: string,
  force: KnotportdUpdateForce | undefined
): (
  census: KnotportdTerminalCensus,
  hostDaemonProtocols?: readonly number[]
) => KnotportdUpdatePlan {
  return (census, hostDaemonProtocols) =>
    planKnotportdUpdate({
      record,
      candidateVersion,
      census,
      candidateDaemonProtocol: CURRENT_KNOTPORTD_DAEMON_PROTOCOL,
      ...(hostDaemonProtocols ? { hostDaemonProtocols } : {}),
      ...(force !== undefined ? { force } : {})
    })
}
