/** Persist journal, fence, then profile flush before remote calls. Crashes may leave a non-authoritative stale journal; a fence without a journal requires destination evidence before release. */
import { randomUUID } from 'node:crypto'
import { getManagedKnotportdFenceEnvironmentId } from '../../../shared/remote-runtime/ssh/managed-knotportd-ssh-owner'
import type { KnotportdMigrationBlocker } from '../../../shared/knotportd-migration/knotportd-migration-preflight'
import {
  KNOTPORTD_MIGRATION_SOURCE_CUTOVER_VERSION,
  type KnotportdMigrationSourceCutover
} from '../../../shared/knotportd-migration/knotportd-migration-source-cutover'
import type { SshTarget } from '../../../shared/remote-runtime/ssh/ssh-types'
import { assertKnotportdMigrationRequestFits } from '../../managed-server/migration/catalog/knotportd-migration-request-budget'
import { createKnotportdMigrationManifest } from '../../persistence/migrating-knotportd-catalog/source/catalog/knotportd-migration-manifest-export'
import {
  findKnotportdMigrationSourceCutoverForTarget,
  removeKnotportdMigrationSourceCutover,
  writeKnotportdMigrationSourceCutover
} from '../../persistence/migrating-knotportd-catalog/cutover-journals/knotportd-migration-cutover-journal'
import {
  confirmKnotportdMigrationTerminalsUnderFence,
  type KnotportdMigrationTerminalVerdict
} from './knotportd-migration-terminal-gate'
import type { SshTargetKnotportdClaims } from '../targets/ssh-target-knotportd-claims'
import {
  isBlockingKnotportdMigrationBlocker,
  preflightKnotportdMigrationExport,
  type KnotportdMigrationPreflightStore
} from '../targets/ssh-target-knotportd-preflight'
import { knotportdMigrationRefusalReason } from '../../managed-server/migration/cutover/knotportd-migration-refusal-reason'
import {
  preservesKnotportdMigrationBridgedPanes,
  type KnotportdMigrationPaneLeasePredicate
} from './knotportd-migration-bridged-panes'

export const KNOTPORTD_MIGRATION_LEAVE_BEHIND_TERMINALS =
  'knotportd_migration_leave_behind_terminals'
export const KNOTPORTD_MIGRATION_LEAVE_BEHIND_TERMINALS_REASON =
  'Move anyway needs every terminal on this host closed first, and Knotport could not confirm they all exited. Close them, or end them on the host, then connect again.'

export type KnotportdMigrationFenceState =
  | { state: 'none' }
  | { state: 'fenced'; cutover: KnotportdMigrationSourceCutover }
  /** Empty-host deploys record provisioning intent instead of a migration journal. */
  | { state: 'owned-by-deploy'; environmentId: string }
  /** Unexplained ownership requires recovery, never automatic release. */
  | { state: 'fenced-unverifiable'; environmentId: string }
  /** Stale journals grant no staging authority. */
  | { state: 'stale-journal'; cutover: KnotportdMigrationSourceCutover }

/** Throws when the journal cannot be read: an unreadable record keeps the host fenced. */
export function resolveKnotportdMigrationFence(
  userDataPath: string,
  target: SshTarget
): KnotportdMigrationFenceState {
  const cutover = findKnotportdMigrationSourceCutoverForTarget(userDataPath, target.id)
  const ownerEnvironmentId = getManagedKnotportdFenceEnvironmentId(target)
  if (cutover) {
    return ownerEnvironmentId === cutover.destinationEnvironmentId &&
      target.generation === cutover.sshTargetGeneration
      ? { state: 'fenced', cutover }
      : { state: 'stale-journal', cutover }
  }
  if (!ownerEnvironmentId) {
    return { state: 'none' }
  }
  return target.knotportdProvisioning
    ? { state: 'owned-by-deploy', environmentId: ownerEnvironmentId }
    : { state: 'fenced-unverifiable', environmentId: ownerEnvironmentId }
}

export type KnotportdMigrationFenceResult =
  | { outcome: 'fenced'; cutover: KnotportdMigrationSourceCutover; resumed: boolean }
  | {
      outcome: 'refused'
      verdict: 'live' | 'unverifiable'
      code: string
      reason: string
      blockers?: KnotportdMigrationBlocker[]
    }

export async function fenceKnotportdMigrationSource(args: {
  userDataPath: string
  store: KnotportdMigrationPreflightStore
  claims: SshTargetKnotportdClaims
  targetId: string
  destinationEnvironmentId: string
  destinationName: string
  terminalProof: KnotportdMigrationTerminalVerdict
  isBridgedPaneLease?: KnotportdMigrationPaneLeasePredicate
  now?: () => Date
  signal?: AbortSignal
}): Promise<KnotportdMigrationFenceResult> {
  const target = args.store.getSshTarget(args.targetId)
  if (!target) {
    return refuse('unverifiable', 'knotportd_migration_target_not_found', 'The SSH host is gone.')
  }
  const existing = resolveKnotportdMigrationFence(args.userDataPath, target)
  if (existing.state === 'fenced') {
    return existing.cutover.destinationEnvironmentId === args.destinationEnvironmentId
      ? { outcome: 'fenced', cutover: existing.cutover, resumed: true }
      : refuse('live', 'knotportd_migration_in_progress', 'Another migration holds this SSH host.')
  }
  if (existing.state !== 'none') {
    return refuse(
      'unverifiable',
      `knotportd_migration_${existing.state.replaceAll('-', '_')}`,
      fenceStateReason(existing)
    )
  }
  const proof = args.terminalProof
  if (proof.verdict !== 'exited' && proof.verdict !== 'bridged') {
    return refuse(proof.verdict, 'knotportd_migration_terminals', proof.reason)
  }
  const preflight = preflightKnotportdMigrationExport(
    args.store,
    target.id,
    undefined,
    proof.verdict === 'bridged' ? proof.bridgedPtyIds : []
  )
  if (!preflight.claimable) {
    return {
      ...refuse(
        // Only a proven blocker reads live; one that is merely unanswered stays unverifiable.
        preflight.blockers
          .filter(isBlockingKnotportdMigrationBlocker)
          .every((blocker) => blocker.category === 'live-or-unverifiable')
          ? 'unverifiable'
          : 'live',
        'knotportd_migration_preflight_blocked',
        knotportdMigrationRefusalReason(preflight.blockers)
      ),
      blockers: preflight.blockers
    }
  }
  const generation = args.claims.ensureGeneration(target.id)
  const now = (args.now ?? (() => new Date()))().toISOString()
  const manifest = createKnotportdMigrationManifest(
    args.store,
    { ...target, generation },
    { migrationId: randomUUID(), destinationEnvironmentId: args.destinationEnvironmentId }
  )
  if (
    proof.verdict === 'bridged' &&
    target.managedServerLeaveBehind &&
    !preservesKnotportdMigrationBridgedPanes(
      manifest.payload,
      args.store.getSshRemotePtyLeases(target.id),
      proof.bridgedPtyIds,
      args.isBridgedPaneLease
    )
  ) {
    return refuse(
      proof.relayVerdict,
      KNOTPORTD_MIGRATION_LEAVE_BEHIND_TERMINALS,
      KNOTPORTD_MIGRATION_LEAVE_BEHIND_TERMINALS_REASON
    )
  }
  // Reject before journaling so an unsendable manifest cannot pin the fence.
  assertKnotportdMigrationRequestFits({ manifest })
  const cutover: KnotportdMigrationSourceCutover = {
    version: KNOTPORTD_MIGRATION_SOURCE_CUTOVER_VERSION,
    migrationId: manifest.migrationId,
    phase: 'source-fenced',
    startedAt: now,
    updatedAt: now,
    destinationEnvironmentId: args.destinationEnvironmentId,
    destinationName: args.destinationName,
    sshTargetId: target.id,
    sshTargetGeneration: generation,
    manifestSha256: manifest.manifestSha256,
    provenPtyIds: proof.verdict === 'exited' ? proof.provenPtyIds : [],
    ...(proof.verdict === 'bridged' ? { bridgedPtyIds: proof.bridgedPtyIds } : {}),
    // Capture before commit; this journaled export is the evidence of what the destination receives.
    manifest
  }
  writeKnotportdMigrationSourceCutover(args.userDataPath, cutover)
  args.claims.fenceForMigration(target.id, args.destinationEnvironmentId, generation)
  await args.claims.flush(args.signal)
  // Recheck under fence for terminals started after the original proof.
  const underFence = confirmKnotportdMigrationTerminalsUnderFence(
    args.store,
    target.id,
    args.terminalProof
  )
  if (underFence.verdict !== 'exited' && underFence.verdict !== 'bridged') {
    await releaseUnstagedFence(args, cutover)
    return refuse(underFence.verdict, 'knotportd_migration_terminals', underFence.reason)
  }
  return { outcome: 'fenced', cutover, resumed: false }
}

type FenceReleaseArgs = {
  userDataPath: string
  claims: SshTargetKnotportdClaims
  signal?: AbortSignal
}

async function releaseUnstagedFence(
  args: FenceReleaseArgs,
  cutover: KnotportdMigrationSourceCutover
): Promise<void> {
  if (cutover.phase !== 'source-fenced') {
    throw new Error('knotportd_migration_fence_release_after_stage')
  }
  await releaseKnotportdMigrationFence(args, cutover)
}

/** Drop owner before journal so an interrupted release leaves a harmless stale journal, never unexplained ownership. */
export async function releaseKnotportdMigrationFence(
  args: FenceReleaseArgs,
  cutover: KnotportdMigrationSourceCutover
): Promise<void> {
  args.claims.release(cutover.sshTargetId, cutover.destinationEnvironmentId)
  await args.claims.flush(args.signal)
  removeKnotportdMigrationSourceCutover(args.userDataPath, cutover.migrationId)
}

/** Unregistered destinations could stage nothing; registered destinations must prove durable abort instead. */
export async function releaseUndeployedMigrationFence(args: {
  userDataPath: string
  claims: SshTargetKnotportdClaims
  targetId: string
  isDestinationRegistered: (environmentId: string) => boolean | Promise<boolean>
  signal?: AbortSignal
}): Promise<'released' | 'none'> {
  const cutover = findKnotportdMigrationSourceCutoverForTarget(args.userDataPath, args.targetId)
  if (!cutover) {
    return 'none'
  }
  if (await args.isDestinationRegistered(cutover.destinationEnvironmentId)) {
    throw new Error('knotportd_migration_destination_registered')
  }
  await releaseUnstagedFence(args, cutover)
  return 'released'
}

function fenceStateReason(state: KnotportdMigrationFenceState): string {
  switch (state.state) {
    case 'owned-by-deploy':
      return 'Knotport already runs on this SSH host.'
    case 'fenced-unverifiable':
      return 'This SSH host is held for a migration whose record is missing. Recover it from this host’s Knotport server first.'
    case 'stale-journal':
      return 'A migration record names this SSH host but its fence is gone. Resolve that migration first.'
    case 'fenced':
    case 'none':
      return 'This SSH host is not in a state a migration can start from.'
  }
}

function refuse(
  verdict: 'live' | 'unverifiable',
  code: string,
  reason: string
): Extract<KnotportdMigrationFenceResult, { outcome: 'refused' }> {
  return { outcome: 'refused', verdict, code, reason }
}
