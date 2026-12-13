// Rollback restores a pre-activation snapshot: older builds may not understand newer state.
// Stop, rescue, restore, then launch; the rescue and fenced journal allow recovery of interrupted steps.
import { logKnotportdActivationOutcome } from '../activation/knotportd-activation-outcome-log'
import type { KnotportdHostTransport } from './knotportd-host-transport'
import type { KnotportdActivationRecord } from '../activation/knotportd-activation-record'
import type { KnotportdTerminalCensus } from '../../../shared/remote-runtime/knotportd-lifecycle/knotportd-terminal-census'
import type { KnotportdActivationVerdict } from '../activation/knotportd-activation-gate'
import type { KnotportdDaemonProtocolFacts } from '../activation/knotportd-daemon-protocol-crossing'
import { readKnotportdActivationRecord } from '../activation/knotportd-activation-record-store'
import { sameKnotportdActivationRecord } from '../activation/knotportd-activation-transaction'
import type { RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'
import {
  resolveKnotportdActivationReadinessTimeout,
  withKnotportdActivationLock
} from '../activation/knotportd-activation-lock'
import { knotportdActivationFenceRefusal } from '../activation/knotportd-activation-fence-hold'
import { KNOTPORTD_STARTUP_READINESS_TIMEOUT_MS } from '../../../shared/remote-runtime/knotportd-distribution/knotportd-profile-preflight'
import { rollbackKnotportdLocked } from '../lifecycle/knotportd-rollback-transition'

export type KnotportdRollbackOptions = {
  conn: KnotportdHostTransport
  host: RemoteHostPlatform
  remoteHome: string
  record: KnotportdActivationRecord
  nodePath: string
  userDataDir: string
  bindHost: string
  port: number
  census: KnotportdTerminalCensus
  /** Close terminal admission, then recount under the host lock; any failure is unverifiable. */
  recountCensus: (admissionFenceId?: string) => Promise<KnotportdTerminalCensus>
  /** Reopen admission if rollback leaves the incumbent serving. */
  releaseIncumbentAdmission: (admissionFenceId?: string) => Promise<void>
  /** Expected hash from the client's copy of the rollback target. */
  targetBuildHash: string
  /** Protocol facts from the same target bytes. */
  targetDaemonProtocol: KnotportdDaemonProtocolFacts
  readinessTimeoutMs?: number
  now?: () => Date
  sleep?: (ms: number) => Promise<void>
  signal?: AbortSignal
}

export type KnotportdRollbackResult =
  | {
      outcome: 'rolled-back'
      target: string
      discarded: string[]
      verdict: KnotportdActivationVerdict
    }
  | { outcome: 'refused'; code: string; reason: string }
  | { outcome: 'failed'; code: string; reason: string }

export async function rollbackKnotportd(
  input: KnotportdRollbackOptions
): Promise<KnotportdRollbackResult> {
  const options = {
    ...input,
    readinessTimeoutMs: resolveKnotportdActivationReadinessTimeout(
      input.readinessTimeoutMs,
      KNOTPORTD_STARTUP_READINESS_TIMEOUT_MS
    )
  }
  return logKnotportdActivationOutcome(
    `rollback to ${options.record.previous ?? 'none'}`,
    () =>
      withKnotportdActivationLock(
        options,
        async (lock) => {
          if (
            !sameKnotportdActivationRecord(
              await readKnotportdActivationRecord(options),
              options.record
            )
          ) {
            return {
              outcome: 'refused',
              code: 'knotportd_rollback_record_changed',
              reason:
                'The host activation record changed while this rollback was waiting. Refresh the ' +
                'host state and review the new rollback target before trying again.'
            }
          }
          return rollbackKnotportdLocked(options, lock)
        },
        async () => {
          const { code, reason } = await knotportdActivationFenceRefusal(options, 'rollback')
          return { outcome: 'refused', code, reason }
        }
      ),
    ['rolled-back']
  )
}
