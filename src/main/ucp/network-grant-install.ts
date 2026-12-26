// Installs the pinned version of an active grant into Knotport's managed grant folder. The stored
// envelope must digest to the grant's `manifest_digest`, and every blob is pulled with the grant
// bearer and checked against its SHA-256 and length before anything is written. Files land in a
// staging folder that replaces the grant's folder in one rename, so a failed pull leaves nothing.
import { randomUUID } from 'node:crypto'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  canonicalJson,
  machineArtifactEnvelope,
  sha256Hex
} from '../../shared/network/artifact-canonical-json'
import {
  ARTIFACT_LIMITS,
  RemoteArtifactEnvelopeWire,
  isSafeLogicalPath,
  type ArtifactEnvelope
} from '../../shared/network/artifact-envelope'
import type { ArtifactVersion } from '../../shared/network/artifact-registry-wire'
import type { NetworkGrant } from '../../shared/network/network-grant-wire'
import { ArtifactBlobMismatchError, type NetworkArtifactClient } from './network-artifact-client'
import type { GrantBearerAuth, NetworkGrantClient } from './network-grant-client'
import type { UcpCloudCallAuth } from './ucp-cloud-commerce-client'
import { UcpCloudRequestError } from './ucp-cloud-client'

export type GrantInstallation = {
  installPath: string
  manifestDigest: string
  versionLabel: string
  artifactKinds: string[]
  files: { path: string; sha256: string; byteLength: number }[]
}

export type GrantInstallDeps = {
  grants: NetworkGrantClient
  artifacts: NetworkArtifactClient
  /** The managed folder that holds one subfolder per connected grant. */
  rootDir: string
}

/** A grant ID is a UUID; anything else never becomes a folder name. */
export function grantFolderName(grantId: string): string {
  if (!/^[A-Za-z0-9-]{8,64}$/.test(grantId)) {
    throw new ArtifactBlobMismatchError('The grant ID is not one this computer can store.')
  }
  return grantId
}

async function readPinnedVersion(
  deps: GrantInstallDeps,
  grant: NetworkGrant,
  accountAuth: UcpCloudCallAuth,
  bearer: GrantBearerAuth
): Promise<ArtifactVersion> {
  try {
    return await deps.artifacts.getVersion(accountAuth, grant.resource_id, grant.manifest_digest)
  } catch (error) {
    // A private listing may be readable only under the grant itself.
    if (error instanceof UcpCloudRequestError && [401, 403, 404].includes(error.statusCode)) {
      return deps.artifacts.getVersion(bearer, grant.resource_id, grant.manifest_digest)
    }
    throw error
  }
}

/** The envelope, refused unless its canonical digest is the one the grant pins. */
export async function verifiedGrantEnvelope(
  version: ArtifactVersion,
  manifestDigest: string
): Promise<ArtifactEnvelope> {
  const envelope = RemoteArtifactEnvelopeWire.parse(version.envelope)
  const digest = await sha256Hex(canonicalJson(machineArtifactEnvelope(envelope)))
  if (digest !== manifestDigest || version.manifest_digest !== manifestDigest) {
    throw new ArtifactBlobMismatchError(
      'The version the server returned does not match the digest this grant pins.'
    )
  }
  return envelope
}

export async function installGrantArtifact(
  deps: GrantInstallDeps,
  grant: NetworkGrant,
  auth: { account: UcpCloudCallAuth; bearer: GrantBearerAuth }
): Promise<GrantInstallation> {
  const version = await readPinnedVersion(deps, grant, auth.account, auth.bearer)
  const envelope = await verifiedGrantEnvelope(version, grant.manifest_digest)
  const pulled: { path: string; sha256: string; bytes: Uint8Array }[] = []
  for (const blob of envelope.blobs) {
    if (!isSafeLogicalPath(blob.logical_path) || blob.byte_length > ARTIFACT_LIMITS.maxBlobBytes) {
      throw new ArtifactBlobMismatchError(`The blob path ${blob.logical_path} is not safe.`)
    }
    const bytes = await deps.grants.pullBlob(
      auth.bearer,
      grant.resource_id,
      grant.manifest_digest,
      blob.sha256,
      blob.byte_length
    )
    if (bytes.byteLength !== blob.byte_length) {
      throw new ArtifactBlobMismatchError(`${blob.logical_path} is not the declared length.`)
    }
    pulled.push({ path: blob.logical_path, sha256: blob.sha256, bytes })
  }

  const finalDir = join(deps.rootDir, grantFolderName(grant.id))
  const staging = join(deps.rootDir, `.staging-${randomUUID()}`)
  const installation: GrantInstallation = {
    installPath: join(finalDir, 'files'),
    manifestDigest: grant.manifest_digest,
    versionLabel: envelope.version_label,
    artifactKinds: [...envelope.artifact_kinds],
    files: pulled.map((file) => ({
      path: file.path,
      sha256: file.sha256,
      byteLength: file.bytes.byteLength
    }))
  }
  try {
    await mkdir(staging, { recursive: true, mode: 0o700 })
    for (const file of pulled) {
      const target = join(staging, 'files', ...file.path.split('/'))
      await mkdir(dirname(target), { recursive: true, mode: 0o700 })
      await writeFile(target, file.bytes, { mode: 0o600 })
    }
    await writeFile(
      join(staging, 'grant.json'),
      JSON.stringify({
        grant_id: grant.id,
        resource_id: grant.resource_id,
        artifact_id: envelope.artifact_id,
        ...installation,
        installPath: undefined
      }),
      { mode: 0o600 }
    )
    await rm(finalDir, { recursive: true, force: true })
    await rename(staging, finalDir)
  } catch (error) {
    await rm(staging, { recursive: true, force: true })
    throw error
  }
  return installation
}

/** Removes what a grant installed, after a revoke. */
export async function removeGrantArtifact(rootDir: string, grantId: string): Promise<void> {
  await rm(join(rootDir, grantFolderName(grantId)), { recursive: true, force: true })
}
