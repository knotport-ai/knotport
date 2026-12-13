/** Journal durably before mutation so interrupted deploys can finish or recover. Release the fence only once the host is provably settled on one slot. */
import { knotportdRemoteBaseDir } from '../install/knotportd-remote-windows-node'
import { randomUUID } from 'node:crypto'
import type {
  KnotportdDeployOptions,
  KnotportdDeployResult
} from '../install/knotportd-remote-deploy'
import { withActivatedVersion } from './knotportd-activation-record'
import {
  readKnotportdActivationRecord,
  writeKnotportdActivationRecord
} from './knotportd-activation-record-store'
import { launchAndJudgeKnotportdSlot } from './knotportd-candidate-launch-verdict'
import { recountLostInProcessCount } from './knotportd-update-plan'
import {
  asksCandidateForLiveDaemons,
  awaitsCandidateDaemonProbe,
  censusForLockedRecord,
  countedLockedRecord,
  knotportdUpdatePlanner,
  type KnotportdUpdatePlan
} from './knotportd-activation-census'
import { runFencedStop } from './knotportd-fenced-stop'
import { KNOTPORTD_LOG_FILENAME } from '../install/knotportd-remote-host-support'
import {
  KNOTPORTD_SNAPSHOT_SPACE_INSUFFICIENT_CODE,
  knotportdSnapshotRoomRefusal
} from '../host-state/knotportd-snapshot-room'
import { knotportdSnapshotDirName } from '../host-state/knotportd-state-snapshot'
import { captureKnotportdActivationSnapshot } from './knotportd-activation-snapshot-capture'
import { joinRemotePath } from '../../ssh/remote-host/ssh-remote-platform'
import { computeLocalKnotportdBuildHash } from '../install/knotportd-local-build-hash'
import { preflightKnotportdCandidate } from './knotportd-candidate-preflight'
import type { KnotportdActivationLockControl } from './knotportd-activation-lock'
import type { KnotportdActivateTransaction } from './knotportd-activation-transaction'
import {
  createKnotportdActivationTransaction,
  withKnotportdActivationCandidateReady,
  withKnotportdActivationIncumbentStopped,
  withKnotportdActivationSnapshot
} from './knotportd-activation-transaction-transitions'
import { writeKnotportdActivationTransaction } from './knotportd-activation-transaction-store'
import {
  execKnotportdRemoteOr,
  withoutAbortSignal
} from '../install/knotportd-remote-runtime-control'
import {
  initialKnotportdActivationAdmissionCommand,
  parseInitialKnotportdActivationAdmission
} from './knotportd-initial-activation-admission'
import { knotportdSlotDir, type KnotportdSlotIdentity } from './knotportd-recovery-slot'
import {
  resolveTransactionIncumbent,
  restartAfterSnapshotFailure,
  restoreAfterRejectedCandidate,
  stopTransactionIncumbent
} from './knotportd-transaction-incumbent'
import { withKnotportdLogTail } from '../install/knotportd-remote-log-tail'
import { knotportdCandidateLaunchFailureCode } from '../../knotportd/diagnostics/knotportd-host-unavailable'
import { errorMessage } from '../../../shared/errors/error-message'

type Outcome = Extract<KnotportdDeployResult, { outcome: 'installed-not-activated' }>

export const KNOTPORTD_ACTIVATION_POLICY_REFUSED_CODE = 'knotportd_activation_policy_refused'

export async function activateInstalledKnotportd(
  options: KnotportdDeployOptions & { localKnotportdDir: string },
  fullVersion: string,
  remoteDir: string,
  lock: KnotportdActivationLockControl
): Promise<KnotportdDeployResult> {
  const now = options.now ?? ((): Date => new Date())
  const notActivated = (
    code: string,
    reason: string,
    extra: { startCheckFailed?: true; forceable?: true } = {}
  ): Outcome => ({ outcome: 'installed-not-activated', fullVersion, code, reason, ...extra })
  const deferred = (defer: Extract<KnotportdUpdatePlan, { action: 'defer' }>): Outcome =>
    notActivated(defer.code, defer.reason, defer.forceable ? { forceable: true } : {})
  const record = await readKnotportdActivationRecord(options)
  const planFor = knotportdUpdatePlanner(record, fullVersion, options.force)
  const census = censusForLockedRecord(options, record)
  let plan = planFor(census)
  if (plan.action === 'noop') {
    return { outcome: 'already-active', fullVersion }
  }
  const refusal = options.admitRecord?.(record, fullVersion)
  if (refusal) {
    return notActivated(KNOTPORTD_ACTIVATION_POLICY_REFUSED_CODE, refusal)
  }
  // Read the candidate's identity before any stop: a bundle without the Node launcher
  // (e.g. a standalone Bun build) must refuse here, while the incumbent still serves.
  let candidateBuildHash: string
  try {
    candidateBuildHash = computeLocalKnotportdBuildHash(options.localKnotportdDir)
  } catch (error) {
    return notActivated(
      'knotportd_candidate_identity_unreadable',
      `The ${fullVersion} bundle at ${options.localKnotportdDir} has no readable launcher to prove ` +
        `which build a launch serves: ${errorMessage(error)} Nothing was stopped.`,
      { startCheckFailed: true }
    )
  }
  const asksCandidate = asksCandidateForLiveDaemons(census, options.force)
  if (plan.action === 'defer' && !awaitsCandidateDaemonProbe(census, plan, asksCandidate)) {
    return deferred(plan)
  }
  const preflight = await preflightKnotportdCandidate(
    { ...options, remoteInstallDir: remoteDir, fullVersion },
    asksCandidate
  )
  if ('failure' in preflight) {
    return notActivated(preflight.code, preflight.failure, { startCheckFailed: true })
  }
  const { hostDaemonProtocols } = preflight
  plan = planFor(census, hostDaemonProtocols)
  if (plan.action === 'defer') {
    return deferred(plan)
  }

  // Proven not running and unstartable (#52171): it is never relaunched here, so its hash is not needed.
  let leaveStopped = census.incumbentStopped === true
  let incumbent: KnotportdSlotIdentity | null = null
  if (record.active) {
    const resolved = await resolveTransactionIncumbent(options, record.active, leaveStopped)
    if ('unverified' in resolved) {
      return notActivated(
        'knotportd_incumbent_identity_unverifiable',
        `The active knotportd ${record.active} build identity could not be verified before ` +
          `stopping it: ${resolved.unverified} Nothing was stopped.`
      )
    }
    incumbent = resolved
  } else {
    const admission = parseInitialKnotportdActivationAdmission(
      await execKnotportdRemoteOr(
        options,
        initialKnotportdActivationAdmissionCommand(
          options.host,
          options.userDataDir,
          remoteDir,
          options.nodePath
        )
      )
    )
    if (admission.decision === 'defer') {
      return notActivated(admission.code, admission.reason)
    }
  }

  // Scan snapshot room before recount so slow scans cannot outdate stop admission.
  const roomless = await knotportdSnapshotRoomRefusal(options, record, fullVersion)
  if (roomless) {
    return notActivated(KNOTPORTD_SNAPSHOT_SPACE_INSUFFICIENT_CODE, roomless)
  }

  const startedAt = now()
  let transaction: KnotportdActivateTransaction = createKnotportdActivationTransaction({
    transactionId: randomUUID(),
    candidateVersion: fullVersion,
    appVersion: options.appVersion,
    recordBefore: record,
    snapshotDirName: knotportdSnapshotDirName(fullVersion, startedAt.getTime()),
    now: startedAt
  })
  const beginMutating = (): void => {
    lock.retainOnError()
    // After mutation starts, cancellation would strand a stopped host; finish or roll back.
    options = withoutAbortSignal(options)
  }
  if (incumbent) {
    // Recount immediately before stop; the initial census may predate a long upload.
    const fenced = await runFencedStop({
      recountCensus: () =>
        countedLockedRecord(options, record)
          ? options.recountCensus()
          : Promise.reject(new Error('not the incumbent this update counted')),
      releaseIncumbentAdmission: options.releaseIncumbentAdmission,
      now: () => now().getTime(),
      refuse: (recounted) => {
        const plan =
          recountLostInProcessCount(census, recounted) ?? planFor(recounted, hostDaemonProtocols)
        return plan.action === 'defer' ? deferred(plan) : null
      },
      prepare: () => writeKnotportdActivationTransaction(options, transaction),
      stale: () =>
        notActivated(
          'knotportd_update_terminal_census_unavailable',
          'The terminal count went stale before the current server could be stopped, so nothing ' +
            'was stopped. Knotport will try the update again.'
        ),
      stop: () => {
        beginMutating()
        // A stop that signalled a live process proves the incumbent was serving after all.
        return stopTransactionIncumbent(
          options,
          incumbent,
          lock,
          () => {
            leaveStopped = false
          },
          remoteDir
        )
      },
      stopMayHaveBeenSent: (unstopped) => unstopped === null || unstopped.stopMayBeUnderway
    })
    if ('refused' in fenced) {
      return fenced.refused
    }
    if (fenced.stopped) {
      return notActivated(
        'knotportd_outgoing_stop_incomplete',
        `${fenced.stopped.reason} No snapshot was taken and the candidate was not started. Knotport ` +
          'requires matching runtime readiness before signaling an incumbent and confirmed exit ' +
          'before snapshotting.'
      )
    }
  } else {
    await writeKnotportdActivationTransaction(options, transaction)
    beginMutating()
  }
  transaction = withKnotportdActivationIncumbentStopped(transaction, now())
  await writeKnotportdActivationTransaction(options, transaction)

  const captured = await captureKnotportdActivationSnapshot(options, transaction, record)
  if (captured.state === 'failed') {
    const { reason } = captured
    const restarted = incumbent
      ? ` The incumbent was stopped before snapshotting; ${await restartAfterSnapshotFailure(options, incumbent, lock, leaveStopped)}`
      : ''
    throw new Error(
      `Could not snapshot ${options.userDataDir} before activating ${fullVersion}` +
        `${reason ? `: ${reason}` : ''}. Knotport's persisted state carries no schema version, so ` +
        'without a snapshot a rollback has no way back. Refusing to activate. Fix what stops ' +
        `the copy (often a full disk or quota on ${knotportdRemoteBaseDir(options.host, options.remoteHome)}), ` +
        `then reconnect.${restarted}`
    )
  }
  const { snapshot } = captured
  transaction = withKnotportdActivationSnapshot(transaction, captured.state, now())
  await writeKnotportdActivationTransaction(options, transaction)

  const { verdict, launchError } = await launchAndJudgeKnotportdSlot(options, {
    remoteInstallDir: remoteDir,
    fullVersion,
    buildHash: candidateBuildHash
  })
  if (verdict.decision === 'reject') {
    const [code, reason] =
      launchError === undefined
        ? [verdict.code, verdict.reason]
        : [
            knotportdCandidateLaunchFailureCode(launchError),
            `The candidate failed while starting: ${errorMessage(launchError)}`
          ]
    const restored = await restoreAfterRejectedCandidate(options, lock, {
      launchedDir: knotportdSlotDir(options, transaction.candidateVersion),
      launchedVersion: transaction.candidateVersion,
      transactionStartedAt: transaction.startedAt,
      incumbent,
      restoreState: transaction.snapshot,
      leaveIncumbentStopped: leaveStopped
    })
    const located =
      `${reason} Candidate stderr is at ` +
      `${joinRemotePath(options.host, remoteDir, KNOTPORTD_LOG_FILENAME)}. ${restored}`
    return notActivated(code, await withKnotportdLogTail(options, remoteDir, located), {
      startCheckFailed: true
    })
  }

  const recordAfter = withActivatedVersion(record, fullVersion, snapshot, now(), options.appVersion)
  transaction = withKnotportdActivationCandidateReady(transaction, recordAfter, now())
  await writeKnotportdActivationTransaction(options, transaction)
  await writeKnotportdActivationRecord(options, recordAfter)
  return { outcome: 'installed-and-activated', fullVersion, verdict }
}
