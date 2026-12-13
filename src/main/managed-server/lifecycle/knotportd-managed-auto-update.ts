import {
  planManagedKnotportdAutoUpdate,
  type ManagedKnotportdAutoUpdateSkip
} from './knotportd-managed-update-decision'
import { KnotportdCrashLoopError } from './knotportd-managed-crash-loop'
import { materializeKnotportdArtifact } from '../../knotportd/artifact-slots/knotportd-artifact-materializer'
import {
  KnotportdArtifactsUnavailableError,
  KnotportdHostUnsupportedError
} from '../../knotportd/diagnostics/knotportd-host-unavailable'
import { findIncompleteManagedKnotportdMigration } from './knotportd-managed-migration-status'
import { KNOTPORTD_ACTIVATION_FENCE_BUSY_CODE } from '../activation/knotportd-activation-fence-hold'
import { resolveLinkedKnotportdContext } from './knotportd-managed-runtime-context'
import { runManagedKnotportdUpdate } from './knotportd-runtime-maintenance'
import { withManagedKnotportdLifecycle } from './knotportd-managed-lifecycle'
import type { KnotportdUpdateDeferCode } from '../activation/knotportd-update-plan'
import { readLocalFullVersion } from '../install/remote-versioned-install'

export type ManagedKnotportdAutoUpdateOutcome =
  | { outcome: 'skipped'; reason: ManagedKnotportdAutoUpdateSkip }
  | { outcome: 'updated'; activeVersion: string }
  | { outcome: 'deferred'; code: string; reason: string }
  /** Candidate rejection or update failure; consult host state before assuming the incumbent serves. */
  | { outcome: 'failed'; reason: string }

const WAITING_CODES: ReadonlySet<string> = new Set<
  KnotportdUpdateDeferCode | typeof KNOTPORTD_ACTIVATION_FENCE_BUSY_CODE
>([
  KNOTPORTD_ACTIVATION_FENCE_BUSY_CODE,
  'knotportd_update_terminals_running',
  'knotportd_update_terminal_census_unavailable',
  'knotportd_update_strands_live_terminals',
  'knotportd_update_daemon_protocol_unverifiable',
  'knotportd_update_ends_in_process_terminals',
  'knotportd_update_chats_running',
  'knotportd_update_chats_uncounted'
])

/** Temporary deferrals retry on later connects; interrupted activations require recovery. */
export function isWaitingKnotportdUpdateDeferral(code: string): boolean {
  return WAITING_CODES.has(code)
}

export async function autoUpdateManagedKnotportdEnvironment(
  userDataPath: string,
  args: {
    environmentId: string
    appVersion: string
    /** Read under the lifecycle lock to observe prior overlapping attempts. */
    failedBefore: () => boolean
    onUpdating: () => void
  }
): Promise<ManagedKnotportdAutoUpdateOutcome> {
  return await withManagedKnotportdLifecycle(userDataPath, args.environmentId, async (managed) => {
    // Restarting during migration would race cutover staging.
    if (findIncompleteManagedKnotportdMigration(userDataPath, managed.environment.id)) {
      return { outcome: 'skipped', reason: 'migrating' }
    }
    const context = await resolveLinkedKnotportdContext(managed.environment, managed.deployment)
    const candidateVersion = await bundledManagedKnotportdVersion(context.serverTarget)
    const plan = planManagedKnotportdAutoUpdate({
      record: context.activationRecord,
      candidateVersion,
      appVersion: args.appVersion,
      failedBefore: args.failedBefore()
    })
    if (plan.action === 'skip') {
      return { outcome: 'skipped', reason: plan.reason }
    }
    args.onUpdating()
    let lockedSkip: ManagedKnotportdAutoUpdateSkip | null = null
    try {
      const result = await runManagedKnotportdUpdate(userDataPath, managed, context, {
        // Another desktop may activate or stop a newer build during upload; recheck under the fence.
        admitRecord: (record) => {
          const locked = planManagedKnotportdAutoUpdate({
            record,
            candidateVersion,
            appVersion: args.appVersion,
            failedBefore: false
          })
          if (locked.action === 'update') {
            return null
          }
          lockedSkip = locked.reason
          return `Auto-update skipped under the host fence: ${locked.reason}.`
        }
      })
      if (lockedSkip) {
        return { outcome: 'skipped', reason: lockedSkip }
      }
      if (result.outcome !== 'deferred') {
        return { outcome: 'updated', activeVersion: result.activeVersion }
      }
      return isWaitingKnotportdUpdateDeferral(result.code)
        ? { outcome: 'deferred', code: result.code, reason: result.reason }
        : { outcome: 'failed', reason: result.reason }
    } catch (error) {
      // The host already runs this build; the brake's reason shows on its server status instead.
      if (error instanceof KnotportdCrashLoopError) {
        return { outcome: 'skipped', reason: 'current' }
      }
      return { outcome: 'failed', reason: error instanceof Error ? error.message : String(error) }
    }
  })
}

type KnotportdTarget = Parameters<typeof materializeKnotportdArtifact>[0]

// Packaged templates cannot change during this session; avoid repeated hashing.
const bundledVersions = new Map<KnotportdTarget, Promise<string | null>>()

/** This build's knotportd version for `target`; null when the build bundles none for it. */
export function bundledManagedKnotportdVersion(target: KnotportdTarget): Promise<string | null> {
  let version = bundledVersions.get(target)
  if (!version) {
    version = materializeKnotportdArtifact(target).then(readLocalFullVersion, (error: unknown) => {
      if (
        error instanceof KnotportdHostUnsupportedError ||
        error instanceof KnotportdArtifactsUnavailableError
      ) {
        return null
      }
      throw error
    })
    // A transient local failure must not stick for the session.
    version.catch(() => bundledVersions.delete(target))
    bundledVersions.set(target, version)
  }
  return version
}
