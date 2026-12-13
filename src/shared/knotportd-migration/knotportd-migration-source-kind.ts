/** Legacy SSH omits source.kind to preserve signed bytes/digests. Other kinds must set kind and omit sshTargetId:
 * older destinations strip unknown fields, then fail parsing instead of importing a non-SSH source as SSH. */
import type {
  KnotportdMigrationLocalWslManifestSource,
  KnotportdMigrationManifestSource,
  KnotportdMigrationSshManifestSource
} from './knotportd-migration-manifest'
import { KNOTPORTD_MIGRATION_LOCAL_WSL_SOURCE_RUNTIME_CAPABILITY } from '../remote-runtime/protocol/knotportd-runtime-capabilities'

export const KNOTPORTD_MIGRATION_SSH_RELAY_SOURCE_KIND = 'ssh-relay' as const

/** Non-SSH kinds and the destination capability that proves a destination parses each one. */
export const KNOTPORTD_MIGRATION_SOURCE_KIND_CAPABILITIES = {
  'local-wsl': KNOTPORTD_MIGRATION_LOCAL_WSL_SOURCE_RUNTIME_CAPABILITY
} as const

export type KnotportdMigrationNonSshSourceKind =
  keyof typeof KNOTPORTD_MIGRATION_SOURCE_KIND_CAPABILITIES
export type KnotportdMigrationSourceKind =
  | typeof KNOTPORTD_MIGRATION_SSH_RELAY_SOURCE_KIND
  | KnotportdMigrationNonSshSourceKind

export const KNOTPORTD_MIGRATION_SOURCE_KIND_UNKNOWN = 'knotportd_migration_source_kind_unknown'

/** A manifest source as it travels: this build may not know every field a newer peer signed. */
export type KnotportdMigrationWireSource = Readonly<Record<string, unknown>>

export function knotportdMigrationManifestSourceKind(
  source: KnotportdMigrationWireSource
): KnotportdMigrationSourceKind {
  if (source.kind === undefined) {
    return KNOTPORTD_MIGRATION_SSH_RELAY_SOURCE_KIND
  }
  // An explicit 'ssh-relay' is refused too: SSH has exactly one encoding, so one digest.
  if (isNonSshSourceKind(source.kind)) {
    return source.kind
  }
  throw new Error(KNOTPORTD_MIGRATION_SOURCE_KIND_UNKNOWN)
}

function isNonSshSourceKind(kind: unknown): kind is KnotportdMigrationNonSshSourceKind {
  return (
    typeof kind === 'string' && Object.hasOwn(KNOTPORTD_MIGRATION_SOURCE_KIND_CAPABILITIES, kind)
  )
}

/** The capability a destination must advertise before it may see this source; null for SSH. */
export function requiredKnotportdMigrationSourceCapability(
  source: KnotportdMigrationWireSource
): string | null {
  const kind = knotportdMigrationManifestSourceKind(source)
  return kind === KNOTPORTD_MIGRATION_SSH_RELAY_SOURCE_KIND
    ? null
    : KNOTPORTD_MIGRATION_SOURCE_KIND_CAPABILITIES[kind]
}

export function isKnotportdMigrationLocalWslSource(
  source: KnotportdMigrationManifestSource
): source is KnotportdMigrationLocalWslManifestSource {
  return 'kind' in source && source.kind === 'local-wsl'
}

/** For the SSH conversion's own steps: a WSL manifest reaching them is a bug, never a fallback. */
export function requireKnotportdMigrationSshSource(
  source: KnotportdMigrationManifestSource
): KnotportdMigrationSshManifestSource {
  if (isKnotportdMigrationLocalWslSource(source)) {
    throw new Error('knotportd_migration_source_not_ssh')
  }
  return source
}
