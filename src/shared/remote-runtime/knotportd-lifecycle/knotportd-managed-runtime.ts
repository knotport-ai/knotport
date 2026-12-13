import type { PublicKnownRuntimeEnvironment } from '../host-catalog/runtime-environments'
import type { KnotportdTerminalCensus } from './knotportd-terminal-census'
import type { KnotportdMigrationBlocker } from '../../knotportd-migration/knotportd-migration-preflight'
import type { KnotportdMigrationSourceCutoverPhase } from '../../knotportd-migration/knotportd-migration-source-cutover'
import type { KnotportdDaemonRetirementVerdict } from './knotportd-stop-request'
import type { SshManagedServerLinkedProject } from '../ssh/ssh-types'
import type { KnotportdStaleLockEvidence } from './knotportd-stale-lock-reclaim'

export const KNOTPORTD_MANAGED_REMOTE_PORT = 6_768

/** Refused because terminals are, or may be, still running on the host. */
export type KnotportdManagedRefusal = {
  outcome: 'refused'
  verdict: 'live' | 'unverifiable'
  code: string
  reason: string
  /** Only saved state blocks, which a confirmed "Move anyway" leaves on this desktop. */
  canLeaveBehind?: true
}

export type KnotportdManagedDeferral = {
  outcome: 'deferred'
  candidateVersion: string
  code: string
  reason: string
  /** False when force cannot make the rejected lifecycle transition safe. */
  forceable?: boolean
}

/** The one deferral Update anyway may pass: counted terminals the daemon carries across. */
export const KNOTPORTD_UPDATE_TERMINALS_RUNNING_CODE = 'knotportd_update_terminals_running'

/** Deferrals over a census no daemon answered; force passes them only once the candidate proves no daemon is running. */
const KNOTPORTD_UPDATE_UNCOUNTED_TERMINALS_CODES: ReadonlySet<string> = new Set([
  'knotportd_update_terminal_census_unavailable',
  'knotportd_update_daemon_protocol_unverifiable'
])

/** Chats run inside the server, so a restart ends their turns; only a confirmed full force passes. */
export const KNOTPORTD_UPDATE_CHATS_RUNNING_CODE = 'knotportd_update_chats_running'
/** The server did not count its chats (older builds don't), so passing live terminals may end some. */
export const KNOTPORTD_UPDATE_CHATS_UNCOUNTED_CODE = 'knotportd_update_chats_uncounted'

export function isKnotportdUpdateChatsDeferral(code: string): boolean {
  return (
    code === KNOTPORTD_UPDATE_CHATS_RUNNING_CODE || code === KNOTPORTD_UPDATE_CHATS_UNCOUNTED_CODE
  )
}

/** Forcing these may end terminals the server runs itself, so the user confirms that first. */
export function isKnotportdUncountedTerminalsDeferral(code: string): boolean {
  return KNOTPORTD_UPDATE_UNCOUNTED_TERMINALS_CODES.has(code)
}

/** The confirmation an Update anyway needs after a deferred update, or null when force cannot pass it. */
export function knotportdUpdateAnywayConfirmation(
  result: { outcome: string } | KnotportdManagedDeferral
): 'counted' | 'uncounted' | null {
  if (result.outcome !== 'deferred' || !('code' in result) || result.forceable !== true) {
    return null
  }
  if (result.code === KNOTPORTD_UPDATE_TERMINALS_RUNNING_CODE) {
    return 'counted'
  }
  return isKnotportdUncountedTerminalsDeferral(result.code) ? 'uncounted' : null
}

/** Update anyway passes counted live-terminal deferrals, preserves version admission, and requires the confirmed incumbent build. */
export type KnotportdManagedPastLiveTerminals = {
  incumbentVersion: string | null
  /** The terminal count was unknown; the user accepted that terminals the server runs itself end. */
  uncounted?: true
}

export type KnotportdManagedDeployResult =
  | {
      outcome: 'created' | 'updated' | 'already-current'
      environment: PublicKnownRuntimeEnvironment
      activeVersion: string
    }
  | KnotportdManagedDeferral

export type KnotportdManagedRollbackResult =
  | {
      outcome: 'rolled-back'
      environment: PublicKnownRuntimeEnvironment
      activeVersion: string
      discarded: string[]
    }
  | { outcome: 'refused' | 'failed'; code: string; reason: string }

/** A recovery that needs the operator to accept restoring a snapshot over changed state. */
export const KNOTPORTD_RECOVERY_CHANGED_STATE_CODE = 'knotportd_recovery_changed_state'

export type KnotportdManagedRecoveryResult =
  | { outcome: 'none' }
  | { outcome: 'pending'; code: string; reason: string }
  | {
      outcome: 'recovered'
      resolution: 'committed' | 'restored-incumbent'
      activeVersion: string | null
      environment: PublicKnownRuntimeEnvironment
    }
  | KnotportdManagedRefusal

/** Only a proven `exited` unlinks the server locally; anything less keeps it linked. */
export type KnotportdManagedStopResult =
  | {
      outcome: 'unlinked'
      verdict: 'exited'
      environmentId: string
      sshTargetId: string
      stoppedVersion: string | null
      retirement: KnotportdDaemonRetirementVerdict | null
    }
  | KnotportdManagedRefusal

/** Refuse restart with live or unverifiable terminals: the daemon outlives knotportd and retains its inherited environment. */
export type KnotportdManagedRestartResult =
  | { outcome: 'restarted'; environmentId: string }
  | { outcome: 'terminals-running'; liveSessions: number | null; liveRelays?: number | null }
  | { outcome: 'not-restarted'; reason: string }

/** A dry run, or a confirmation pinned to the lock record that dry run showed. */
export type KnotportdManagedStaleLockReclaimRequest =
  | { yes: false }
  | { yes: true; expectNonce: string }

/** `knotportd --reclaim-stale-lock` run on a managed host's active slot (#32177). */
export type KnotportdManagedStaleLockReclaimResult =
  | {
      status: 'none' | 'eligible' | 'refused'
      message: string
      lockPath: string
      evidence?: KnotportdStaleLockEvidence
    }
  /** `notRestarted` says why the server did not start again once its lock was cleared. */
  | {
      status: 'reclaimed'
      environmentId: string
      message: string
      lockPath: string
      /** The record the reclaim acted on. */
      evidence?: KnotportdStaleLockEvidence
      notRestarted?: string
    }
  /** No remote reclaim occurred. reclaimWithoutPin requires manual reclaim because the host cannot pin confirmation;
   * otherwise lockPath names the lock to delete manually. */
  | { status: 'unsupported'; message: string; lockPath?: string; reclaimWithoutPin?: true }
  /** The slot runs the command but gave no answer this client understands; nothing is known. */
  | { status: 'no-answer'; message: string }
  /** Another lifecycle step holds the host; nothing changed. */
  | { status: 'busy'; message: string }

/** Forget only unlinks this desktop; an unreachable server may still run, so its verdict remains unverifiable. */
export type KnotportdManagedForgetResult =
  | {
      outcome: 'forgotten'
      verdict: 'unverifiable'
      environmentId: string
      /** Absent for a WSL host, which Knotport reaches without SSH. */
      sshTargetId?: string
    }
  | KnotportdManagedRefusal

export type KnotportdManagedCancelStopResult =
  | { outcome: 'none' }
  /** The stop was withdrawn before knotportd acted on it; the server keeps serving. */
  | { outcome: 'canceled'; activeVersion: string }
  /** knotportd had already exited; finish with stop to unlink the server. */
  | { outcome: 'already-stopped' }
  | KnotportdManagedRefusal

export type KnotportdManagedRuntimeStatus = {
  environmentId: string
  sshTargetId: string
  activeVersion: string | null
  previousVersion: string | null
  activatedAt: string | null
  rollbackAvailable: boolean
  recovery:
    | {
        operation: 'activate'
        phase: 'prepared' | 'incumbent-stopped' | 'snapshot-captured' | 'candidate-ready'
        version: string
        startedAt: string
      }
    | {
        operation: 'rollback'
        phase:
          | 'prepared'
          | 'incumbent-stopped'
          | 'rescue-captured'
          | 'rollback-state-restored'
          | 'target-ready'
        version: string
        startedAt: string
      }
    | {
        operation: 'decommission'
        phase: 'prepared' | 'stop-dispatched' | 'process-exited'
        version: string
        startedAt: string
      }
    | null
  /** Terminals the daemon runs; `null` counts are unverifiable and block updates and stops. */
  terminals: KnotportdTerminalCensus
  /** An unfinished dormant migration into this server; a rollback is refused while it runs. */
  migration: {
    migrationId: string
    phase: KnotportdMigrationSourceCutoverPhase
    startedAt: string
  } | null
  /** The last update this client deferred for this server, cleared once one goes through. */
  deferredUpdate: (KnotportdManagedDeferral & { deferredAt: string }) | null
  /** The Knotport release that activated `activeVersion`; absent when unknown or from older desktops. */
  activeAppVersion?: string | null
  /** This desktop's bundled build when Update would move the host to it; absent from older desktops. */
  availableUpdate?: string | null
}

export type KnotportdManagedConversionResult =
  | {
      /** Committed on the server and retired from the SSH host. */
      outcome: 'converted'
      environment: PublicKnownRuntimeEnvironment
      migrationId: string
      /** Projects the server already held, so this desktop's own state for them did not move. */
      linkedProjects?: SshManagedServerLinkedProject[]
      /** Moved automations the server would not re-enable; they stay off there. */
      automationsLeftDisabled?: number
    }
  | KnotportdManagedDeferral
  | KnotportdManagedRefusal

export type KnotportdManagedPendingMigrationRow = {
  migrationId: string
  environmentId: string
  name: string
  sshTargetId: string
  phase: KnotportdMigrationSourceCutoverPhase
  startedAt: string
}

export type KnotportdDeltaMoveRow = {
  kind: 'repository' | 'folder-workspace' | 'project-group'
  id: string
  label: string
}

/** What moving a host's newer projects would add, and what the server will keep as it is. */
export type KnotportdDeltaMovePreview = {
  sshTargetId: string
  environmentId: string
  added: KnotportdDeltaMoveRow[]
  /** Projects an older build changed or removed; the server keeps its own copy of these. */
  notReflected: { edited: KnotportdDeltaMoveRow[]; removed: KnotportdDeltaMoveRow[] }
  blockers: KnotportdMigrationBlocker[]
}

export type KnotportdDeltaMoveResult =
  | { outcome: 'moved'; migrationId: string }
  | { outcome: 'refused'; code: string; reason: string; blockers?: KnotportdMigrationBlocker[] }
