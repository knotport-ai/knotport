import { createHash, randomUUID } from 'node:crypto'

import {
  KNOTPORTD_MIGRATION_MANIFEST_VERSION,
  parseKnotportdMigrationManifest
} from '../../../../../shared/knotportd-migration/knotportd-migration-manifest-validation'

import type {
  KnotportdMigrationCatalogPayload,
  KnotportdMigrationManifest
} from '../../../../../shared/knotportd-migration/knotportd-migration-manifest'

import {
  KNOTPORTD_MIGRATION_BLOB_KIND_CONTRACTS,
  type KnotportdMigrationBlobDescriptor
} from '../../../../../shared/knotportd-migration/knotportd-migration-blob-transfer'

import {
  knotportdMigrationAutomationRunHistoryBlob,
  serializeKnotportdMigrationAutomationRunHistory,
  withKnotportdMigrationAutomationRunHistory
} from '../../../../../shared/knotportd-migration/knotportd-migration-automation-run-history'

import type { SshTarget } from '../../../../../shared/remote-runtime/ssh/ssh-types'
import type { Store } from '../../../loading-store/store'
import { collectKnotportdMigrationSourceCatalog } from './knotportd-source-catalog'
import { computeKnotportdMigrationManifestSha256 } from '../../../../knotportd/migration/knotportd-migration-manifest-digest'
import {
  IDENTITY_KNOTPORTD_MIGRATION_PATH_REWRITER,
  rewriteKnotportdMigrationPayloadPaths,
  type KnotportdMigrationPathRewriter
} from '../../path-rewrite/knotportd-migration-path-rewrite'

import {
  KNOTPORTD_MIGRATION_MANIFEST_TOO_LARGE,
  describeOversizedKnotportdMigrationPayload,
  formatKib
} from '../../../../managed-server/migration/catalog/knotportd-migration-payload-capacity'

import { hasDormantState } from '../dormancy/knotportd-migration-dormant-state'

export type KnotportdMigrationExportStore = Pick<
  Store,
  | 'collectKnotportdMigrationSourceDormantState'
  | 'getFolderWorkspaces'
  | 'getProjectGroups'
  | 'getRepos'
> & {
  /** Groups the server's record wins for: still read for row ownership, never exported. */
  serverOwnedProjectGroupIds?: ReadonlySet<string>
}

export type KnotportdMigrationManifestExportOptions = {
  migrationId?: string
  now?: () => Date
  destinationEnvironmentId?: string
  onlyCatalog?: KnotportdMigrationCatalogIds
  /** Maps source paths to destination paths before signing; identity for an SSH host. */
  rewrite?: KnotportdMigrationPathRewriter
  /** Re-export a journal written before run history moved out of the manifest, as it was signed. */
  inlineAutomationRuns?: boolean
}

export type KnotportdMigrationExportedBlob = {
  descriptor: KnotportdMigrationBlobDescriptor
  bytes: Buffer
}

export type KnotportdMigrationManifestExport = {
  manifest: KnotportdMigrationManifest
  /** The bytes of every blob the manifest names. */
  blobs: KnotportdMigrationExportedBlob[]
}

export function createKnotportdMigrationManifest(
  store: KnotportdMigrationExportStore,
  target: SshTarget,
  options: KnotportdMigrationManifestExportOptions = {}
): KnotportdMigrationManifest {
  return exportKnotportdMigrationManifest(store, target, options).manifest
}

export function exportKnotportdMigrationManifest(
  store: KnotportdMigrationExportStore,
  target: SshTarget,
  options: KnotportdMigrationManifestExportOptions = {}
): KnotportdMigrationManifestExport {
  const rewrite = options.rewrite ?? IDENTITY_KNOTPORTD_MIGRATION_PATH_REWRITER
  const collected = restrictCatalog(
    collectKnotportdMigrationSourceCatalog(store, target),
    options.onlyCatalog
  )
  const serverOwned = store.serverOwnedProjectGroupIds
  const sourcePayload = serverOwned
    ? {
        ...collected,
        projectGroups: collected.projectGroups.filter((group) => !serverOwned.has(group.id))
      }
    : collected
  const source = {
    sshTargetId: target.id,
    sshTargetGeneration: target.generation ?? null,
    targetLabel: target.label
  }
  const dormantState = store.collectKnotportdMigrationSourceDormantState(
    source,
    sourcePayload,
    options.destinationEnvironmentId
  )
  // Select dormant state using source identities before rewriting destination paths.
  const rewritten = rewriteKnotportdMigrationPayloadPaths(
    { ...sourcePayload, ...(hasDormantState(dormantState) ? { dormantState } : {}) },
    rewrite
  )
  const { payload, runHistory } = options.inlineAutomationRuns
    ? { payload: rewritten, runHistory: null }
    : moveAutomationRunsToBlob(rewritten)
  const unsigned = {
    version: KNOTPORTD_MIGRATION_MANIFEST_VERSION,
    migrationId: options.migrationId ?? randomUUID(),
    createdAt: (options.now ?? (() => new Date()))().toISOString(),
    source,
    payload,
    ...(options.destinationEnvironmentId
      ? { destinationEnvironmentId: options.destinationEnvironmentId }
      : {})
  }
  try {
    // Sign what the journal and the host read back: the parsed form (the parser keeps only the fields
    // it knows) of the JSON (a value with toJSON serializes differently), never the live objects.
    const { manifestSha256: _unsigned, ...normalized } = parseKnotportdMigrationManifest({
      ...JSON.parse(JSON.stringify(unsigned)),
      manifestSha256: UNSIGNED_DIGEST
    })
    if (runHistory) {
      // Refuse here what the destination's commit would refuse, while nothing is fenced.
      withKnotportdMigrationAutomationRunHistory(normalized, runHistory.bytes.toString('utf8'))
    }
    return {
      manifest: {
        ...normalized,
        manifestSha256: computeKnotportdMigrationManifestSha256(normalized)
      },
      blobs: runHistory ? [runHistory] : []
    }
  } catch (error) {
    if (error instanceof Error && error.message === KNOTPORTD_MIGRATION_MANIFEST_TOO_LARGE) {
      throw new Error(describeOversizedKnotportdMigrationPayload(payload))
    }
    throw error
  }
}

/** Run history scales with every run ever kept, so it travels beside the manifest, never in it. */
function moveAutomationRunsToBlob(payload: KnotportdMigrationCatalogPayload): {
  payload: KnotportdMigrationCatalogPayload
  runHistory: KnotportdMigrationExportedBlob | null
} {
  if (!payload.dormantState?.automationRuns?.length) {
    return { payload, runHistory: null }
  }
  const { automationRuns, ...dormantState } = payload.dormantState
  // The JSON round trip matches what the manifest's own normalization keeps.
  const bytes = Buffer.from(
    serializeKnotportdMigrationAutomationRunHistory(JSON.parse(JSON.stringify(automationRuns))),
    'utf8'
  )
  const maxBytes = KNOTPORTD_MIGRATION_BLOB_KIND_CONTRACTS['automation-run-history'].maxBytes
  if (bytes.length > maxBytes) {
    throw new Error(
      `This SSH host's automation run history is too large to move to its Knotport server ` +
        `(${formatKib(bytes.length)}, limit ${formatKib(maxBytes)}). Delete automations you no ` +
        `longer need from this host's projects; their run history goes with them. Then reconnect. ` +
        `(knotportd_migration_automation_run_history_too_large)`
    )
  }
  const ref = { sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length }
  return {
    payload: {
      ...payload,
      dormantState: { ...dormantState, automationRunHistory: ref }
    },
    runHistory: { descriptor: knotportdMigrationAutomationRunHistoryBlob(ref), bytes }
  }
}

const UNSIGNED_DIGEST = '0'.repeat(64)

export type KnotportdMigrationCatalogIds = {
  repositoryIds: ReadonlySet<string>
  folderWorkspaceIds: ReadonlySet<string>
  projectGroupIds: ReadonlySet<string>
}

export function knotportdMigrationCatalogIds(
  payloads: readonly KnotportdMigrationCatalogPayload[]
): KnotportdMigrationCatalogIds {
  return {
    repositoryIds: new Set(payloads.flatMap((p) => p.repositories.map((row) => row.id))),
    folderWorkspaceIds: new Set(payloads.flatMap((p) => p.folderWorkspaces.map((row) => row.id))),
    projectGroupIds: new Set(payloads.flatMap((p) => p.projectGroups.map((row) => row.id)))
  }
}

function restrictCatalog(
  payload: KnotportdMigrationCatalogPayload,
  ids: KnotportdMigrationCatalogIds | undefined
): KnotportdMigrationCatalogPayload {
  if (!ids) {
    return payload
  }
  return {
    repositories: payload.repositories.filter((row) => ids.repositoryIds.has(row.id)),
    folderWorkspaces: payload.folderWorkspaces.filter((row) => ids.folderWorkspaceIds.has(row.id)),
    projectGroups: payload.projectGroups.filter((row) => ids.projectGroupIds.has(row.id))
  }
}
