// Moves an extraction's blobs into the registry: each one declared, uploaded and committed, and
// refused unless the registry's own scan passed it. Bytes are re-hashed before upload, so a file
// that changed after extraction fails here instead of publishing something the preview never showed.
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import type { ArtifactEnvelope } from '../../shared/network/artifact-envelope'
import type { ArtifactBlobSource } from '../network/extractors/assemble-artifact-parts'
import type { NetworkArtifactClient } from './network-artifact-client'
import type { UcpCloudCallAuth } from './ucp-cloud-commerce-client'

export class ArtifactUploadError extends Error {
  constructor(
    readonly code: 'source_missing' | 'source_changed' | 'scan_failed',
    message: string
  ) {
    super(message)
    this.name = 'ArtifactUploadError'
  }
}

async function blobBytes(source: ArtifactBlobSource): Promise<Uint8Array> {
  if (source.kind === 'bytes') {
    return source.bytes
  }
  if (source.file.inline) {
    return source.file.inline
  }
  if (!source.file.absolutePath) {
    throw new ArtifactUploadError('source_missing', `${source.file.logicalPath} has no content.`)
  }
  return new Uint8Array(await readFile(source.file.absolutePath))
}

/** Uploads every distinct blob and returns the envelope with each blob's registry ID. */
export async function uploadArtifactBlobs(args: {
  client: NetworkArtifactClient
  auth: UcpCloudCallAuth
  resourceId: string
  envelope: ArtifactEnvelope
  sources: ReadonlyMap<string, ArtifactBlobSource>
}): Promise<ArtifactEnvelope> {
  const committed = new Map<string, string>()
  for (const blob of args.envelope.blobs) {
    if (committed.has(blob.sha256)) {
      continue
    }
    const source = args.sources.get(blob.logical_path)
    if (!source) {
      throw new ArtifactUploadError('source_missing', `${blob.logical_path} is no longer readable.`)
    }
    const bytes = await blobBytes(source)
    if (
      bytes.byteLength !== blob.byte_length ||
      createHash('sha256').update(bytes).digest('hex') !== blob.sha256
    ) {
      throw new ArtifactUploadError(
        'source_changed',
        `${blob.logical_path} changed after it was read. Check the preview again, then publish.`
      )
    }
    const declared = await args.client.declareBlobUpload(args.auth, args.resourceId, {
      sha256: blob.sha256,
      media_type: blob.media_type,
      byte_length: blob.byte_length
    })
    await args.client.putBlobUpload(args.auth, args.resourceId, declared.id, bytes)
    const view = await args.client.commitBlobUpload(args.auth, args.resourceId, declared.id)
    if (view.scan_status !== 'passed') {
      throw new ArtifactUploadError(
        'scan_failed',
        `The Knotport Network scan held back ${blob.logical_path} (${view.scan_status}).`
      )
    }
    committed.set(blob.sha256, view.id)
  }
  return {
    ...args.envelope,
    blobs: args.envelope.blobs.map((blob) => ({ ...blob, blob_id: committed.get(blob.sha256) }))
  }
}
