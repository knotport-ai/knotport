/** Read-only export preflight: catalog rows and representable dormant state can migrate; ownership, live leases and untransferred dependencies block. */
import { isLiveSshPtyLease } from '../../../shared/remote-runtime/ssh/ssh-types'
import type { Store } from '../../persistence/loading-store/store'
import type {
  KnotportdMigrationBlocker,
  KnotportdMigrationPreflight
} from '../../../shared/knotportd-migration/knotportd-migration-preflight'
import {
  createKnotportdMigrationManifest,
  type KnotportdMigrationExportStore
} from '../../persistence/migrating-knotportd-catalog/source/catalog/knotportd-migration-manifest-export'
import {
  collectTargetCatalogBlockers,
  resolveKnotportdPreflightTarget
} from './ssh-target-knotportd-claims'
import { collectUntransferredDependentBlockers } from './ssh-target-knotportd-dependents'
import {
  preservesKnotportdMigrationBridgedPanes,
  type KnotportdMigrationPaneLeasePredicate
} from '../migration-source/knotportd-migration-bridged-panes'

export type KnotportdMigrationPreflightStore = KnotportdMigrationExportStore &
  Pick<
    Store,
    'getSshTarget' | 'getSshRemotePtyLeases' | 'inspectKnotportdMigrationUntransferredDependencies'
  >

/** `owner` passes the environment's own fence only when its migration journal is on disk. */
export function preflightKnotportdMigrationExport(
  store: KnotportdMigrationPreflightStore,
  targetId: string,
  owner?: { environmentId: string; recorded: boolean },
  /** COMPAT(legacy-relay-bridge): leases a bridged proof left running for the bridge. */
  bridgedPtyIds: readonly string[] = []
): KnotportdMigrationPreflight {
  const resolved = resolveKnotportdPreflightTarget(store, targetId, owner)
  if ('result' in resolved) {
    return resolved.result
  }
  const { target } = resolved
  const blockers: KnotportdMigrationBlocker[] = [...collectTargetCatalogBlockers(store, target)]
  const terminalLeases = store
    .getSshRemotePtyLeases(targetId)
    .filter((lease) => isLiveSshPtyLease(lease) && !bridgedPtyIds.includes(lease.ptyId))
    .map(({ ptyId, worktreeId, tabId, leafId, state, updatedAt }) => ({
      ptyId,
      worktreeId,
      tabId,
      leafId,
      state,
      updatedAt
    }))
  if (terminalLeases.length > 0) {
    // A relay PTY cannot move to knotportd; its work must finish first.
    blockers.push({
      code: 'knotportd_migration_direct_ssh_terminal_leases',
      category: 'live-or-unverifiable',
      terminalLeases
    })
  }
  blockers.push(
    ...collectUntransferredDependentBlockers(store, createKnotportdMigrationManifest(store, target))
  )
  return {
    targetId,
    targetLabel: target.label,
    claimable: !blockers.some(isBlockingKnotportdMigrationBlocker),
    blockers
  }
}

/** Confirmed Move anyway can leave saved state, but desktop drafts that cannot be left still block. */
export function leaveBehindClearsKnotportdMigrationBlockers(
  store: KnotportdMigrationPreflightStore & Pick<Store, 'createKnotportdMigrationLeaveBehindView'>,
  targetId: string,
  bridgedPtyIds: readonly string[] = [],
  isBridgedPaneLease?: KnotportdMigrationPaneLeasePredicate
): boolean {
  const view = store.createKnotportdMigrationLeaveBehindView(targetId)
  const preflight = preflightKnotportdMigrationExport(
    {
      ...view,
      getSshTarget: (id) => store.getSshTarget(id),
      getSshRemotePtyLeases: (id) => store.getSshRemotePtyLeases(id)
    },
    targetId,
    undefined,
    bridgedPtyIds
  )
  const target = store.getSshTarget(targetId)
  return (
    preflight.claimable &&
    target !== undefined &&
    preservesKnotportdMigrationBridgedPanes(
      createKnotportdMigrationManifest(view, target).payload,
      store.getSshRemotePtyLeases(targetId),
      bridgedPtyIds,
      isBridgedPaneLease
    )
  )
}

/** Only saved state blocks: a confirmed "Move anyway" may leave it on this desktop. */
export function onlyLeavableKnotportdMigrationBlockers(
  blockers: readonly KnotportdMigrationBlocker[]
): boolean {
  const blocking = blockers.filter(isBlockingKnotportdMigrationBlocker)
  return (
    blocking.length > 0 &&
    blocking.every((blocker) => blocker.code === 'knotportd_migration_dependent_state')
  )
}

export function isBlockingKnotportdMigrationBlocker(blocker: KnotportdMigrationBlocker): boolean {
  return (
    blocker.category !== 'drainable-static-state' &&
    blocker.code !== 'knotportd_migration_saved_port_forwards'
  )
}
