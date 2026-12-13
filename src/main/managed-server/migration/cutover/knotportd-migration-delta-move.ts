/** Journal only additions made after conversion to the same server; retain the full journal chain and source rows. Stage conflicts leave the changed mark and source intact; uncertain outcomes keep the journal for resume. */
import {
  KNOTPORTD_MIGRATION_SOURCE_CUTOVER_VERSION,
  type KnotportdMigrationSourceCutover
} from '../../../../shared/knotportd-migration/knotportd-migration-source-cutover'
import type { KnotportdDeltaMoveResult } from '../../../../shared/remote-runtime/knotportd-lifecycle/knotportd-managed-runtime'
import { recordManagedKnotportdMigration } from '../../../../shared/remote-runtime/host-store/runtime-environment-managed-knotportd-store'
import type { KnownRuntimeEnvironment } from '../../../../shared/remote-runtime/host-catalog/runtime-environments'
import type { SshTarget } from '../../../../shared/remote-runtime/ssh/ssh-types'
import type { Store } from '../../../persistence/loading-store/store'
import {
  abortKnotportdMigrationCutover,
  commitKnotportdMigrationDestination,
  type KnotportdMigrationCutoverContext,
  type KnotportdMigrationDestinationCatalog
} from './knotportd-migration-cutover-coordinator'
import {
  findKnotportdMigrationSourceCutoverForTarget,
  listKnotportdMigrationCutoverChainForTarget,
  removeKnotportdMigrationSourceCutover,
  writeKnotportdMigrationSourceCutover
} from '../../../persistence/migrating-knotportd-catalog/cutover-journals/knotportd-migration-cutover-journal'
import {
  committedKnotportdMigrationChain,
  knotportdDeltaSourceStore,
  planKnotportdDeltaMove,
  unfinishedKnotportdDelta,
  type KnotportdDeltaMovePlan
} from './knotportd-migration-delta-plan'
import { assertKnotportdMigrationRequestFits } from '../catalog/knotportd-migration-request-budget'
import { retainKnotportdMigrationSource } from '../../../persistence/migrating-knotportd-catalog/retained-source/knotportd-migration-source-retention'
import {
  assessKnotportdMigrationTerminals,
  type KnotportdMigrationTerminalVerdict,
  retireProvenExitedLeases,
  type CensusHostRelayTerminals
} from '../../../ssh/migration-source/knotportd-migration-terminal-gate'
import {
  currentKnotportdSourceFingerprint,
  knotportdCatalogFingerprint,
  unmovedKnotportdSourceRows,
  withKeptKnotportdSourceRows
} from '../../../persistence/migrating-knotportd-catalog/retained-source/knotportd-retained-source'
import { collectKnotportdMigrationSourceCatalog } from '../../../persistence/migrating-knotportd-catalog/source/catalog/knotportd-source-catalog'
import type { SshTargetKnotportdClaims } from '../../../ssh/targets/ssh-target-knotportd-claims'
import { knotportdMigrationRefusalReason } from './knotportd-migration-refusal-reason'
import { errorMessage } from '../../../../shared/errors/error-message'

type KnotportdDeltaMoveArgs = {
  userDataPath: string
  store: Store
  claims: SshTargetKnotportdClaims
  target: SshTarget
  environment: KnownRuntimeEnvironment
  /** Build the destination after opening its tunnel: re-pairing during open can replace commit credentials. */
  connectDestination: () => Promise<KnotportdMigrationDestinationCatalog>
  /** Host census proves exit or identifies terminals preserved by the legacy bridge. */
  censusHost?: CensusHostRelayTerminals | null
  /** Serialize journal-through-commit with all other lifecycle changes to this host. */
  runTargetLifecycle: <T>(targetId: string, operation: () => Promise<T>) => Promise<T>
  now?: () => Date
}

export async function runKnotportdDeltaMove(
  args: KnotportdDeltaMoveArgs
): Promise<KnotportdDeltaMoveResult> {
  const { userDataPath, store, target } = args
  const now = args.now ?? (() => new Date())
  const plan = planKnotportdDeltaMove(userDataPath, store, target, { now })
  // Capture baseline with the manifest before awaiting so both describe the same source.
  const planned = currentKnotportdSourceFingerprint(store, target)
  if (!plan.resumes && plan.added.length === 0) {
    return refuse('knotportd_delta_nothing_new', 'An older build added nothing new to move.')
  }
  if (plan.blockers.length > 0) {
    return {
      ...refuse(
        'knotportd_migration_preflight_blocked',
        knotportdMigrationRefusalReason(plan.blockers)
      ),
      blockers: plan.blockers
    }
  }
  if (!plan.resumes) {
    // Reject before journaling or an unsendable delta could pin the fence permanently.
    assertKnotportdMigrationRequestFits({ manifest: plan.manifest })
  }
  const terminals = await assessKnotportdMigrationTerminals(store, target.id, args.censusHost)
  if (terminals.verdict !== 'exited' && terminals.verdict !== 'bridged') {
    return refuse('knotportd_migration_terminals', terminals.reason)
  }
  const settled: SettledTerminals = terminals
  retireProvenExitedLeases(store, target.id, terminals)
  return args.runTargetLifecycle(target.id, async () => {
    // Another move may have journaled or finished while waiting for the lifecycle lock.
    const changedAt = store.getSshTarget(target.id)?.knotportdFence?.sourceChangedAt
    const head = findKnotportdMigrationSourceCutoverForTarget(userDataPath, target.id)
    if (!changedAt || head?.migrationId !== (plan.resumes ?? plan.head).migrationId) {
      return refuse('knotportd_delta_superseded', 'Another move of this host ran first.')
    }
    // Source remains writable before fencing; edits during census must not silently become the manifest's baseline.
    if (!plan.resumes && planned !== currentKnotportdSourceFingerprint(store, target)) {
      return refuse(
        'knotportd_delta_source_changed',
        'This host changed while the move was starting. Try the move again.'
      )
    }
    const cutover = plan.resumes ?? journalDelta(args, plan, planned, settled, now)
    return commitDelta(args, plan, cutover, changedAt, now)
  })
}

type SettledTerminals = Extract<
  KnotportdMigrationTerminalVerdict,
  { verdict: 'exited' | 'bridged' }
>

function journalDelta(
  args: KnotportdDeltaMoveArgs,
  plan: KnotportdDeltaMovePlan,
  planned: string,
  terminals: SettledTerminals,
  now: () => Date
): KnotportdMigrationSourceCutover {
  const timestamp = now().toISOString()
  const cutover: KnotportdMigrationSourceCutover = {
    version: KNOTPORTD_MIGRATION_SOURCE_CUTOVER_VERSION,
    migrationId: plan.manifest.migrationId,
    phase: 'source-fenced',
    startedAt: timestamp,
    updatedAt: timestamp,
    destinationEnvironmentId: plan.environmentId,
    destinationName: plan.head.destinationName,
    sshTargetId: args.target.id,
    sshTargetGeneration: plan.head.sshTargetGeneration,
    manifestSha256: plan.manifest.manifestSha256,
    provenPtyIds: terminals.verdict === 'exited' ? terminals.provenPtyIds : [],
    // COMPAT(legacy-relay-bridge): a move leaves relay terminals running for the bridge too.
    ...(terminals.verdict === 'bridged' ? { bridgedPtyIds: terminals.bridgedPtyIds } : {}),
    supersedesMigrationId: plan.head.migrationId,
    // Retained rows must match the whole source captured with this manifest.
    sourceBaselineFingerprint: planned,
    manifest: plan.manifest
  }
  writeKnotportdMigrationSourceCutover(args.userDataPath, cutover)
  return cutover
}

async function commitDelta(
  args: KnotportdDeltaMoveArgs,
  plan: KnotportdDeltaMovePlan,
  cutover: KnotportdMigrationSourceCutover,
  changedAt: string,
  now: () => Date
): Promise<KnotportdDeltaMoveResult> {
  const { userDataPath, store, target } = args
  // Clear the changed mark and freeze source for the move.
  store.updateSshTarget(target.id, { knotportdFence: { environmentId: plan.environmentId } })
  await args.claims.flush()
  // Record before any new/resumed commit so rollback cannot cross the migration.
  await recordManagedKnotportdMigration(userDataPath, plan.environmentId, now().toISOString())
  let destination: KnotportdMigrationDestinationCatalog
  try {
    destination = await args.connectDestination()
  } catch (error) {
    // No request reached the server; keep the journal for later resume.
    await restoreChangedMark(args, cutover, changedAt)
    throw error
  }
  const context: KnotportdMigrationCutoverContext = {
    userDataPath,
    store: plan.source,
    freshSource: () => knotportdDeltaSourceStore(store, target, plan.moved, cutover.manifest),
    claims: args.claims,
    destination,
    now
  }
  try {
    const committed = await commitKnotportdMigrationDestination(context, cutover.migrationId)
    if (committed.phase !== 'destination-committed' && committed.phase !== 'source-retired') {
      throw new Error(`knotportd_migration_commit_not_proven:${committed.phase}`)
    }
  } catch (error) {
    const released = await releaseUncommittedDelta(args, context, cutover, changedAt)
    if (released === 'released') {
      return refuse('knotportd_delta_refused_by_server', errorMessage(error))
    }
    if (released === 'kept') {
      throw error
    }
  }
  await retainKnotportdMigrationSource(userDataPath, cutover.migrationId, store, now)
  return { outcome: 'moved', migrationId: cutover.migrationId }
}

/** Release only on proven destination absence; otherwise retain journal for resume. Restore the host's changed mark either way. */
async function releaseUncommittedDelta(
  args: KnotportdDeltaMoveArgs,
  context: KnotportdMigrationCutoverContext,
  cutover: KnotportdMigrationSourceCutover,
  changedAt: string
): Promise<'released' | 'committed' | 'kept'> {
  const restoreMark = (): Promise<void> => restoreChangedMark(args, cutover, changedAt)
  try {
    const result = await abortKnotportdMigrationCutover(context, cutover.migrationId, async () => {
      // Restore the mark first so a crash during journal removal leaves a resumable marked host.
      await restoreMark()
      removeKnotportdMigrationSourceCutover(args.userDataPath, cutover.migrationId)
    })
    return result.outcome === 'released' ? 'released' : 'committed'
  } catch {
    await restoreMark()
    return 'kept'
  }
}

async function restoreChangedMark(
  args: Pick<KnotportdDeltaMoveArgs, 'store' | 'claims'>,
  cutover: KnotportdMigrationSourceCutover,
  changedAt: string
): Promise<void> {
  args.store.updateSshTarget(cutover.sshTargetId, {
    knotportdFence: { environmentId: cutover.destinationEnvironmentId, sourceChangedAt: changedAt }
  })
  await args.claims.flush()
}

/** Keep older-build changes only in retained profile rows. */
export async function keepKnotportdServerVersion(args: {
  userDataPath: string
  store: Store
  claims: SshTargetKnotportdClaims
  target: SshTarget
}): Promise<void> {
  const environmentId = args.target.knotportdFence?.environmentId
  const chain = listKnotportdMigrationCutoverChainForTarget(args.userDataPath, args.target.id)
  if (unfinishedKnotportdDelta(chain)) {
    // Unfinished moves may already have copied rows; only commit/abort can decide.
    throw new Error('knotportd_delta_move_unfinished')
  }
  const head = committedKnotportdMigrationChain(chain).at(-1)
  if (!environmentId || !args.target.knotportdFence?.sourceChangedAt || !head) {
    throw new Error('knotportd_delta_not_changed')
  }
  const current = collectKnotportdMigrationSourceCatalog(args.store, args.target)
  const unmoved = unmovedKnotportdSourceRows(current, committedKnotportdMigrationChain(chain))
  writeKnotportdMigrationSourceCutover(args.userDataPath, {
    ...withKeptKnotportdSourceRows(head, unmoved),
    // Explicit reconcile accepts the current retained source as the new baseline.
    sourceBaselineFingerprint: knotportdCatalogFingerprint(current)
  })
  args.store.updateSshTarget(args.target.id, { knotportdFence: { environmentId } })
  await args.claims.flush()
}

function refuse(
  code: string,
  reason: string
): Extract<KnotportdDeltaMoveResult, { outcome: 'refused' }> {
  return { outcome: 'refused', code, reason }
}
