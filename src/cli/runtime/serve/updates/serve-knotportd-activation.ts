/** Cuts a supervised server over to a staged build under the activation journal, so any interruption ends on one proven slot. */
import { randomUUID } from 'node:crypto'
import type { ChildProcess } from 'node:child_process'
import { join } from 'node:path'
import type { ProcessSpec } from '@knotport/process-host/process-spec'
import { errorMessage } from '../../../../shared/errors/error-message'
import { KNOTPORTD_STARTUP_READINESS_TIMEOUT_MS } from '../../../../shared/remote-runtime/knotportd-distribution/knotportd-profile-preflight'
import type { ServeKnotportAppArgs } from '../../../../shared/remote-runtime/serve-supervisor/knotportd-serve-argv'
import type { KnotportdBaseIdentity } from '../../../../main/managed-server/activation/knotportd-activation-record'
import type { KnotportdSlotIdentity } from '../../../../main/managed-server/activation/knotportd-recovery-slot'
import type { KnotportdHostTransport } from '../../../../main/managed-server/install/knotportd-host-transport'
import {
  captureKnotportdActivationSnapshot,
  computeRemoteInstallDir,
  createKnotportdActivationTransaction,
  KNOTPORTD_INSTALL_MODEL,
  knotportdSnapshotDirName,
  readKnotportdActivationRecordStrict,
  readKnotportdCandidateProcess,
  readRemoteKnotportdBuildHash,
  resolveKnotportdActivationReadinessTimeout,
  resolveKnotportdSlotIdentity,
  withKnotportdActivationCandidateProcess,
  withKnotportdActivationIncumbentStopped,
  withKnotportdActivationLock,
  withKnotportdActivationSnapshot,
  writeKnotportdActivationTransaction
} from '../../../../main/managed-server/knotportd-serve-update-runtime'
import type { RemoteHostPlatform } from '../../../../main/ssh/remote-host/ssh-remote-platform'
import { knotportdServeProcessSpec } from '../startup/serve-knotportd-launch'
import { supervisedStopSignal } from '../supervision/serve-supervised-stop'
import {
  launchForegroundCandidate,
  type CandidateSupervisionHandoff
} from './serve-knotportd-candidate-launch'
import {
  commitActivatedKnotportdSlot,
  knotportdSettlementMaintenance,
  settleUnactivatedKnotportdCandidate,
  type KnotportdSettlementMaintenance
} from './serve-knotportd-cutover-settlement'
import {
  claimPendingKnotportdActivationIntent,
  consumePendingKnotportdActivationIntent,
  refusePendingKnotportdActivationIntent,
  type ServeChildExit
} from './serve-knotportd-pending-intent'
import { resolveKnotportdSlotRuntime } from './serve-knotportd-pinned-runtime'
import { readBaseTarballManifest } from './serve-knotportd-slot-selection'
import {
  rememberSupervisorFenceTokens,
  reserveSupervisedProfileState,
  supervisedKnotportdSlotOptions
} from './serve-knotportd-recovery-options'
import type { SupervisedKnotportdCutoverResult } from './serve-knotportd-cutover-result'
export * from './serve-knotportd-cutover-result'

/** A committed candidate that is still running, for ordinary supervision to adopt. */
export type RunningKnotportdCandidate = {
  spec: ProcessSpec
  child: ChildProcess
  handoff: CandidateSupervisionHandoff
}

export async function executeSupervisedKnotportdCutover(options: {
  appRoot: string
  userDataPath: string
  args: ServeKnotportAppArgs
  baseEnv: NodeJS.ProcessEnv
  webClientRoot?: string
  speechRecognizerDir?: string
  /** How the server that may have requested the cutover ended. */
  exit: ServeChildExit
  conn: KnotportdHostTransport
  host: RemoteHostPlatform
  spawnChild: (spec: ProcessSpec) => ChildProcess
  readinessTimeoutMs?: number
  log?: (line: string) => void
}): Promise<SupervisedKnotportdCutoverResult> {
  const { userDataPath } = options
  const isStopped = (): boolean => supervisedStopSignal().aborted
  const claimed = await claimPendingKnotportdActivationIntent({
    userDataPath,
    exit: options.exit,
    isStopped
  })
  if (claimed.kind !== 'intent') {
    return claimed
  }
  const { intent } = claimed
  const { candidateVersion } = intent
  const log = options.log ?? ((line: string) => process.stderr.write(`${line}\n`))
  const slotOpts = supervisedKnotportdSlotOptions(options)
  rememberSupervisorFenceTokens(userDataPath)

  let running: RunningKnotportdCandidate | null = null
  let maintenance: KnotportdSettlementMaintenance | null = null
  let reservation: ReturnType<typeof reserveSupervisedProfileState> | undefined
  const unreserve = (): void => void reservation?.release()
  const activated = (): SupervisedKnotportdCutoverResult => ({
    kind: 'activated',
    running,
    maintenance: maintenance ?? { transactionId: '', settled: 'activated', candidateVersion }
  })
  try {
    return await withKnotportdActivationLock<SupervisedKnotportdCutoverResult>(
      slotOpts,
      async (lock) => {
        const refuse = async (why: string): Promise<SupervisedKnotportdCutoverResult> => {
          await refusePendingKnotportdActivationIntent(userDataPath, intent, why)
          return { kind: 'rolled-back', maintenance: null }
        }
        const recordBefore = await readKnotportdActivationRecordStrict(slotOpts)
        const candidateDir = computeRemoteInstallDir(
          KNOTPORTD_INSTALL_MODEL,
          userDataPath,
          candidateVersion
        )
        const runtime = await resolveKnotportdSlotRuntime(options, candidateDir)
        if (!runtime) {
          return refuse(`candidate slot ${candidateVersion} is missing its runtime executable.`)
        }
        // Without a provable way back the incumbent is restarted rather than replaced.
        let incumbent: KnotportdSlotIdentity
        let previousBase: KnotportdBaseIdentity | undefined
        try {
          const base = recordBefore.active ? null : await readBaseTarballManifest(options.appRoot)
          // A newer base tarball can serve under an older record; that record's slot is not the build to return to.
          const recorded = recordBefore.active ? recordBefore.activeAppVersion : base?.appVersion
          if (recorded !== intent.fromVersion) {
            throw new Error(
              `server ${intent.fromVersion} asked for the update, but the profile records ${recorded ?? 'no build'}.`
            )
          }
          if (recordBefore.active) {
            incumbent = await resolveKnotportdSlotIdentity(slotOpts, recordBefore.active)
          } else {
            if (!base) {
              throw new Error('the base tarball manifest is missing.')
            }
            const remoteDir = join(options.appRoot, 'knotportd')
            const buildHash = await readRemoteKnotportdBuildHash(slotOpts, remoteDir)
            incumbent = { version: base.knotportdVersion, remoteDir, buildHash }
            previousBase = { knotportdVersion: base.knotportdVersion, buildHash }
          }
        } catch (error) {
          return refuse(`the build to return to could not be identified: ${errorMessage(error)}`)
        }

        const startedAt = new Date()
        let transaction = withKnotportdActivationIncumbentStopped(
          createKnotportdActivationTransaction({
            transactionId: randomUUID(),
            candidateVersion,
            appVersion: intent.candidateAppVersion,
            recordBefore,
            snapshotDirName: knotportdSnapshotDirName(candidateVersion, startedAt.getTime()),
            now: startedAt
          }),
          startedAt
        )
        maintenance = knotportdSettlementMaintenance(transaction, 'activated')
        // One write at a time, and settlement waits for the last: a late write must not outlive the fence.
        let journaling = Promise.resolve()
        const journal = (next: typeof transaction): Promise<void> => {
          transaction = next
          journaling = journaling.then(() => writeKnotportdActivationTransaction(slotOpts, next))
          return journaling
        }
        await journal(transaction)
        lock.retainOnError()
        await consumePendingKnotportdActivationIntent(userDataPath)

        // The identity write of a candidate that already ended must land before settlement drains the journal.
        let arming: Promise<void> | undefined
        const settle = async (
          why: string,
          launched: boolean,
          restoredResult: SupervisedKnotportdCutoverResult
        ): Promise<SupervisedKnotportdCutoverResult> => {
          await arming?.catch(() => undefined)
          await journaling.catch(() => undefined)
          unreserve()
          const settled = await settleUnactivatedKnotportdCandidate({
            slotOpts,
            userDataPath,
            intent,
            transaction,
            incumbent,
            launched,
            lock,
            why
          })
          log(`[serve] Server update to ${intent.candidateAppVersion} was not applied: ${why}`)
          return settled.restored ? restoredResult : { kind: 'fenced', reason: settled.reason }
        }
        const rolledBack: SupervisedKnotportdCutoverResult = {
          kind: 'rolled-back',
          maintenance: knotportdSettlementMaintenance(transaction, 'rolled-back')
        }

        // No other server is admitted from the snapshot until the candidate holds the profile lock.
        try {
          reservation = reserveSupervisedProfileState(userDataPath)
        } catch (error) {
          return settle(`the profile is in use: ${errorMessage(error)}`, false, rolledBack)
        }
        const captured = await captureKnotportdActivationSnapshot(
          slotOpts,
          transaction,
          recordBefore
        )
        if (captured.state === 'failed') {
          const detail = captured.reason ? `: ${captured.reason}` : ''
          return settle(`profile state could not be snapshotted${detail}.`, false, rolledBack)
        }
        await journal(withKnotportdActivationSnapshot(transaction, captured.state, new Date()))

        const spec = knotportdServeProcessSpec(
          {
            kind: 'knotportd',
            runtime: runtime.runtime,
            // Node slots boot through the launcher (digest-verified); standalone Bun slots run their embedded server directly.
            entry: runtime.launcherEntry,
            version: candidateVersion
          },
          options.args,
          userDataPath,
          options.baseEnv,
          options.webClientRoot,
          options.speechRecognizerDir,
          undefined,
          { candidateTransactionId: transaction.transactionId }
        )
        log(
          `[serve] Starting candidate server ${intent.candidateAppVersion} (${candidateVersion}).`
        )
        let commit: Promise<void> | undefined
        const judged = await launchForegroundCandidate({
          spec,
          transactionId: transaction.transactionId,
          spawnChild: options.spawnChild,
          expected: { buildHash: intent.buildHash, fullVersion: candidateVersion },
          timeoutMs: resolveKnotportdActivationReadinessTimeout(
            options.readinessTimeoutMs,
            KNOTPORTD_STARTUP_READINESS_TIMEOUT_MS
          ),
          // Journaled before the child may take the profile, so recovery can stop exactly this process.
          beforeArm: (child) =>
            (arming = (async () => {
              const candidateProcess =
                child.pid === undefined ? null : await readKnotportdCandidateProcess(child.pid)
              if (!candidateProcess) {
                throw new Error('the candidate process could not be identified.')
              }
              await journal(
                withKnotportdActivationCandidateProcess(transaction, candidateProcess, new Date())
              )
              reservation?.releaseOnceOwnedBy(candidateProcess)
            })()),
          commit: () =>
            (commit = journaling.then(() =>
              commitActivatedKnotportdSlot({
                slotOpts,
                userDataPath,
                intent,
                recordBefore,
                snapshot: captured.snapshot,
                transaction,
                previousBase
              })
            ))
        })
        if (judged.outcome === 'activated') {
          running = { spec, child: judged.child, handoff: judged.handoff }
          log(`[serve] Activated server ${intent.candidateAppVersion} (${candidateVersion}).`)
          return activated()
        }
        if (commit) {
          // Once a commit write began, only the journal can say which slot owns the profile.
          const committed = await commit.then(
            () => true,
            () => false
          )
          if (committed) {
            return isStopped() ? { kind: 'interrupted' } : activated()
          }
          lock.retain()
          return {
            kind: 'unresolved',
            reason: `The commit of server ${candidateVersion} did not finish; the activation journal decides at the next start.`
          }
        }
        return judged.outcome === 'rejected'
          ? settle(judged.reason, true, rolledBack)
          : settle('the server was stopped during the cutover.', true, { kind: 'interrupted' })
      },
      () => ({ kind: 'unresolved', reason: 'Another run holds the activation fence.' })
    )
  } catch (error) {
    // A committed, running candidate stays adopted even if releasing its fence failed.
    if (running) {
      return activated()
    }
    const reason = `The cutover to server ${candidateVersion} stopped early: ${errorMessage(error)}`
    log(`[serve] ${reason}`)
    return { kind: 'unresolved', reason }
  } finally {
    unreserve()
  }
}
