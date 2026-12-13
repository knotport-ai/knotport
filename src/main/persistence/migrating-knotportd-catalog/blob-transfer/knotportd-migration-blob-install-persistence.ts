import { KNOTPORTD_MIGRATION_BLOB_KIND_CONTRACTS } from '../../../../shared/knotportd-migration/knotportd-migration-blob-transfer'
import type { KnotportdMigrationManifest } from '../../../../shared/knotportd-migration/knotportd-migration-manifest'
import type { PersistedState } from '../../../../shared/knotport-profiles/persisted-state-types'
import { parsePaneKey } from '../../../../shared/workspace-layout/stable-pane-id'
import { getDaemonHistoryDir } from '../../../daemon/launch/daemon-launch-paths'
import { getHistoryRoot } from '../../../pty/history/terminal-history-paths'
import type { StoreRuntimeState } from '../../loading-store/store-runtime-state'
import {
  findKnotportdMigrationImportReceipt,
  isKnotportdMigrationCommitDurable
} from '../catalog-commit/knotportd-catalog-receipt-ledger'
import { installKnotportdMigrationReceivedBlobs } from './knotportd-migration-blob-installers'
import { listKnotportdMigrationReceivedBlobNames } from './knotportd-migration-blob-staging'
import type { KnotportdMigrationRequestIdentity } from './knotportd-migration-staged-file'

type KnotportdMigrationBlobInstallRuntime = Pick<
  StoreRuntimeState,
  | 'state'
  | 'knotportdMigrationBlobRoot'
  | 'knotportdTerminalRestoreHints'
  | 'paneShellPath'
  | 'deferredShellHistoryWorktreeIds'
  | 'writeGeneration'
  | 'lastDurableWriteGeneration'
  | 'knotportdMigrationCommitWriteGenerations'
>

type ClockOptions = { now?: () => Date }
type InstallOptions = ClockOptions & {
  /** Defer history installation while shells run in its worktree. */
  worktreeHasLiveShells?: (worktreeId: string) => boolean
}

const knotportdMigrationBlobInstallContext = Symbol('KnotportdMigrationBlobInstallPersistence')
type KnotportdMigrationBlobInstallContext = {
  runtime: KnotportdMigrationBlobInstallRuntime
}

export class KnotportdMigrationBlobInstallPersistence {
  readonly [knotportdMigrationBlobInstallContext]: KnotportdMigrationBlobInstallContext

  constructor(runtime: KnotportdMigrationBlobInstallRuntime) {
    this[knotportdMigrationBlobInstallContext] = { runtime }
  }

  /** Wait for durable commit or a restart could lose both the catalog and its consumed blobs. */
  installKnotportdMigrationReceivedBlobs(
    manifest: KnotportdMigrationManifest,
    options: InstallOptions = {}
  ): void {
    const receipt = findKnotportdMigrationImportReceipt(
      this[knotportdMigrationBlobInstallContext].runtime.state,
      manifest
    )
    if (receipt?.manifestSha256 !== manifest.manifestSha256) {
      return
    }
    installCommitted(this[knotportdMigrationBlobInstallContext].runtime, manifest, options)
  }

  /** Recover interrupted installs; disk-loaded receipts already prove durability. */
  installPendingKnotportdMigrationReceivedBlobs(options: InstallOptions = {}): void {
    const { runtime } = this[knotportdMigrationBlobInstallContext]
    for (const receipt of [
      ...(runtime.state.knotportdMigrationImportReceipts ?? []),
      ...(runtime.state.knotportdMigrationEvictedReceipts ?? [])
    ]) {
      try {
        installCommitted(runtime, receipt, options)
      } catch (error) {
        console.error(
          `[knotportd-migration] installing received blobs for ${receipt.migrationId} failed:`,
          error
        )
      }
    }
  }

  /** Only the runtime installs pending shell history. */
  hasPendingKnotportdMigrationShellHistory(): boolean {
    const { runtime } = this[knotportdMigrationBlobInstallContext]
    return [
      ...(runtime.state.knotportdMigrationImportReceipts ?? []),
      ...(runtime.state.knotportdMigrationEvictedReceipts ?? [])
    ].some((receipt) =>
      listKnotportdMigrationReceivedBlobNames(
        runtime.knotportdMigrationBlobRoot,
        receipt,
        'shell-history'
      ).some((key) => KNOTPORTD_MIGRATION_BLOB_KIND_CONTRACTS['shell-history'].key.test(key))
    )
  }

  installDeferredKnotportdMigrationShellHistory(
    worktreeId: string,
    options: InstallOptions = {}
  ): void {
    const { runtime } = this[knotportdMigrationBlobInstallContext]
    if (runtime.deferredShellHistoryWorktreeIds.has(worktreeId)) {
      this.installPendingKnotportdMigrationReceivedBlobs(options)
    }
  }

  /** Read without consuming. */
  peekKnotportdMigrationTerminalRestoreHint(
    paneKey: string,
    worktreeId: string,
    options: ClockOptions = {}
  ): string | null {
    return this[knotportdMigrationBlobInstallContext].runtime.knotportdTerminalRestoreHints.peek(
      paneKey,
      worktreeId,
      clock(options)
    )
  }

  /** Consume after spawn, even if it used a different cwd. */
  consumeKnotportdMigrationTerminalRestoreHint(paneKey: string, options: ClockOptions = {}): void {
    this[knotportdMigrationBlobInstallContext].runtime.knotportdTerminalRestoreHints.consume(
      paneKey,
      clock(options)
    )
  }
}

function installCommitted(
  runtime: KnotportdMigrationBlobInstallRuntime,
  migration: KnotportdMigrationRequestIdentity,
  options: InstallOptions
): void {
  if (!isKnotportdMigrationCommitDurable(runtime, migration)) {
    return
  }
  installKnotportdMigrationReceivedBlobs({
    migration,
    root: runtime.knotportdMigrationBlobRoot,
    terminalRestoreHints: runtime.knotportdTerminalRestoreHints,
    shellHistoryRoot: getHistoryRoot(),
    terminalHistoryRoot: getDaemonHistoryDir(),
    paneShellPath: () => runtime.paneShellPath(runtime.state.settings?.terminalDefaultShell),
    worktreeHasLiveShells: options.worktreeHasLiveShells,
    deferredShellHistoryWorktreeIds: runtime.deferredShellHistoryWorktreeIds,
    paneWorktreeId: (paneKey) => findPaneWorktreeId(runtime.state, paneKey),
    workspacePath: (worktreeId) => findWorkspacePath(runtime.state, worktreeId),
    now: clock(options)
  })
}

function clock(options: ClockOptions): number {
  return (options.now ?? (() => new Date()))().getTime()
}

// A git worktree id carries its path; a folder workspace's is on its record.
function findWorkspacePath(state: PersistedState, worktreeId: string): string | null {
  const separator = worktreeId.indexOf('::')
  if (separator > 0) {
    return worktreeId.slice(separator + 2) || null
  }
  return state.folderWorkspaces.find((folder) => folder.id === worktreeId)?.folderPath ?? null
}

// The commit merged the moved session in with its worktree ids unchanged.
function findPaneWorktreeId(state: PersistedState, paneKey: string): string | null {
  const tabId = parsePaneKey(paneKey)?.tabId
  if (!tabId) {
    return null
  }
  const sessions = [state.workspaceSession, ...Object.values(state.workspaceSessionsByHostId ?? {})]
  for (const session of sessions) {
    for (const [worktreeId, tabs] of Object.entries(session?.tabsByWorktree ?? {})) {
      if (tabs.some((tab) => tab.id === tabId)) {
        return worktreeId
      }
    }
  }
  return null
}
