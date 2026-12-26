// Responses of the Knotport Network artifact registry (`/v1/cloud/network/resources/:id/...`):
// blob uploads and commits, immutable versions, and the version list.
import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import {
  ArtifactBlobWire,
  ArtifactRiskFactsWire,
  ArtifactRiskTierWire,
  Sha256HexWire
} from './artifact-envelope'

export const ArtifactUploadWire = lazyZodSchema(() =>
  z.object({ id: z.string().min(1), status: z.string(), expires_at: z.string().optional() })
)
export type ArtifactUpload = z.infer<typeof ArtifactUploadWire>

export const ArtifactBlobCommitWire = lazyZodSchema(() =>
  z.object({
    id: z.string().min(1),
    sha256: Sha256HexWire,
    media_type: z.string(),
    byte_length: z.number().int(),
    scan_status: z.string(),
    scan_report: z.unknown().optional()
  })
)
export type ArtifactBlobCommit = z.infer<typeof ArtifactBlobCommitWire>

export const ArtifactPublicationStateWire = lazyZodSchema(() =>
  z.enum(['published', 'deprecated', 'revoked'])
)
export type ArtifactPublicationState = z.infer<typeof ArtifactPublicationStateWire>

export const ArtifactVersionSummaryWire = lazyZodSchema(() =>
  z.object({
    id: z.string().min(1),
    version_label: z.string().min(1),
    manifest_digest: Sha256HexWire,
    risk_tier: ArtifactRiskTierWire,
    publication_state: ArtifactPublicationStateWire,
    created_at: z.string(),
    deprecated_at: z.string().nullable().optional().default(null)
  })
)
export type ArtifactVersionSummary = z.infer<typeof ArtifactVersionSummaryWire>

export const ArtifactVersionListWire = lazyZodSchema(() =>
  z.object({
    versions: z.array(ArtifactVersionSummaryWire),
    limit: z.number().int().optional(),
    offset: z.number().int().optional()
  })
)
export type ArtifactVersionList = z.infer<typeof ArtifactVersionListWire>

export const ArtifactVersionWire = lazyZodSchema(() =>
  ArtifactVersionSummaryWire.extend({
    resource_id: z.string().min(1),
    /** The stored machine envelope; parse it with `RemoteArtifactEnvelopeWire` before reading. */
    envelope: z.record(z.string(), z.unknown()),
    lens: z.record(z.string(), z.unknown()).nullable().optional().default(null),
    risk_facts: ArtifactRiskFactsWire,
    publisher_signature: z.record(z.string(), z.unknown()).nullable().optional().default(null),
    blobs: z.array(ArtifactBlobWire).default([])
  })
)
export type ArtifactVersion = z.infer<typeof ArtifactVersionWire>

/** Machine fields a discovery item carries for its current published version. */
export function discoveryArtifactFields() {
  return {
    latest_version_label: z.string().nullable().optional(),
    latest_manifest_digest: z.string().nullable().optional(),
    artifact_kinds: z.array(z.string()).optional(),
    interface_transports: z.array(z.string()).optional(),
    input_schema_hash: z.string().nullable().optional(),
    output_schema_hash: z.string().nullable().optional(),
    risk_tier: ArtifactRiskTierWire.nullable().optional().catch(null),
    risk_facts: ArtifactRiskFactsWire.nullable().optional().catch(null)
  }
}
