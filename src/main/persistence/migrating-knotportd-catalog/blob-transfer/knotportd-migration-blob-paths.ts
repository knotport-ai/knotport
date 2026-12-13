import { join } from 'node:path'
import type { KnotportdMigrationBlobDescriptor } from '../../../../shared/knotportd-migration/knotportd-migration-blob-transfer'
import type { KnotportdMigrationManifest } from '../../../../shared/knotportd-migration/knotportd-migration-manifest'
import {
  knotportdMigrationStagingDirectory,
  knotportdMigrationStagingKey,
  type KnotportdMigrationRequestIdentity
} from './knotportd-migration-staged-file'

export const RECEIVED_DIRECTORY = 'received'

export type KnotportdMigrationBlobName = Pick<KnotportdMigrationBlobDescriptor, 'blobKind' | 'key'>

export type ReceivedBlobPathResolver = (
  root: string,
  manifest: KnotportdMigrationRequestIdentity,
  descriptor: KnotportdMigrationBlobName
) => string

export function receivedBlobsDirectory(
  root: string,
  manifest: KnotportdMigrationRequestIdentity
): string {
  return join(root, RECEIVED_DIRECTORY, knotportdMigrationStagingKey(manifest))
}

export function stagedBlobPath(
  root: string,
  manifest: KnotportdMigrationManifest,
  descriptor: KnotportdMigrationBlobDescriptor
): string {
  return join(
    knotportdMigrationStagingDirectory(root, manifest),
    descriptor.blobKind,
    `${descriptor.key}.${descriptor.sha256}.${descriptor.byteLength}.part`
  )
}
