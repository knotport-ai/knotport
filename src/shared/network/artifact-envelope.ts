// The machine-first artifact envelope (`com.knotport.artifact/1`), field for field the contract the
// Knotport Network registry validates. Every field is extracted or derived by code, so publishing
// needs no human prose; the optional `lens` holds a derived or owner-written title and summary and
// is left out of the manifest digest.
import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { KNOTPORT_CLOUD_SERVICE_ORIGIN } from './knotport-cloud-service-origin'

export const ARTIFACT_ENVELOPE_SCHEMA = 'com.knotport.artifact/1' as const
export const ARTIFACT_ENVELOPE_SCHEMA_URL = `${KNOTPORT_CLOUD_SERVICE_ORIGIN}/ucp/schemas/com.knotport/artifact-envelope.v1.json`

export const ARTIFACT_KINDS = [
  'wasm',
  'binary',
  'bundle',
  'skill',
  'dataset',
  'schema',
  'mcp',
  'document'
] as const
export type ArtifactKind = (typeof ARTIFACT_KINDS)[number]

export const ARTIFACT_TRANSPORTS = ['download', 'rest', 'mcp', 'stdio', 'a2a'] as const
export type ArtifactTransport = (typeof ARTIFACT_TRANSPORTS)[number]

export const ARTIFACT_BLOB_ROLES = [
  'module',
  'input_schema',
  'output_schema',
  'manifest',
  'bundle',
  'skill_archive',
  'dataset',
  'attestation',
  'doc'
] as const
export type ArtifactBlobRole = (typeof ARTIFACT_BLOB_ROLES)[number]

export const ARTIFACT_MEDIA_TYPES = [
  'application/octet-stream',
  'application/wasm',
  'application/zip',
  'application/x-tar',
  'application/json',
  'application/schema+json',
  'application/x-ndjson',
  'application/jsonl',
  'application/vnd.apache.parquet',
  'text/csv',
  'text/plain',
  'text/html',
  'text/markdown'
] as const
export type ArtifactMediaType = (typeof ARTIFACT_MEDIA_TYPES)[number]

export const ARTIFACT_RISK_TIERS = ['R0', 'R1', 'R2', 'R3'] as const
export type ArtifactRiskTier = (typeof ARTIFACT_RISK_TIERS)[number]

export const ARTIFACT_LIMITS = {
  maxEnvelopeBytes: 64 * 1024,
  maxBlobBytes: 25 * 1024 * 1024,
  maxBlobs: 64,
  maxCapabilities: 64,
  maxBindings: 16
} as const

const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/
const SHA256_HEX = /^[0-9a-f]{64}$/
const RESERVED_CAPABILITY = /^(?:dev\.ucp\.|com\.knotport\.)/

export function isArtifactIdentifier(value: string): boolean {
  return IDENTIFIER.test(value)
}

export function isSha256Hex(value: string): boolean {
  return SHA256_HEX.test(value)
}

/** A path inside the artifact: relative, forward slashes, never climbing out of its root. */
export function isSafeLogicalPath(path: string): boolean {
  return (
    path.length > 0 &&
    path.length <= 512 &&
    !/[\\:]/.test(path) &&
    // oxlint-disable-next-line no-control-regex -- a logical path must not carry control bytes.
    !/[\u0000-\u001f\u007f]/.test(path) &&
    path.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..')
  )
}

export function isArtifactMediaType(value: string): value is ArtifactMediaType {
  return ARTIFACT_MEDIA_TYPES.some((type) => type === value)
}

const Identifier = (): z.ZodString => z.string().regex(IDENTIFIER)
export const Sha256HexWire = lazyZodSchema(() => z.string().regex(SHA256_HEX))
export const ArtifactRiskTierWire = lazyZodSchema(() => z.enum(ARTIFACT_RISK_TIERS))
export const ArtifactKindWire = lazyZodSchema(() => z.enum(ARTIFACT_KINDS))
export const ArtifactTransportWire = lazyZodSchema(() => z.enum(ARTIFACT_TRANSPORTS))

export const ArtifactBlobWire = lazyZodSchema(() =>
  z.object({
    blob_id: z.string().uuid().nullable().optional(),
    role: z.enum(ARTIFACT_BLOB_ROLES),
    logical_path: z.string().refine(isSafeLogicalPath, 'Unsafe logical path'),
    sha256: Sha256HexWire,
    media_type: z.enum(ARTIFACT_MEDIA_TYPES),
    byte_length: z.number().int().min(1).max(ARTIFACT_LIMITS.maxBlobBytes)
  })
)
export type ArtifactBlob = z.infer<typeof ArtifactBlobWire>

export const ArtifactOperationWire = lazyZodSchema(() =>
  z.object({
    id: Identifier(),
    input_schema_hash: Sha256HexWire.optional(),
    output_schema_hash: Sha256HexWire.optional()
  })
)
export type ArtifactOperation = z.infer<typeof ArtifactOperationWire>

export const ArtifactCapabilityWire = lazyZodSchema(() =>
  z.object({
    id: Identifier().refine((id) => !RESERVED_CAPABILITY.test(id), 'Reserved capability id'),
    version: Identifier().optional(),
    operations: z.array(ArtifactOperationWire).default([])
  })
)
export type ArtifactCapability = z.infer<typeof ArtifactCapabilityWire>

export const ArtifactBindingWire = lazyZodSchema(() =>
  z.object({
    transport: ArtifactTransportWire,
    endpoint: z
      .string()
      .url()
      .regex(/^https:\/\/[^/?#@]+/i)
      .optional(),
    operations: z.array(Identifier()).default([])
  })
)
export type ArtifactBinding = z.infer<typeof ArtifactBindingWire>

export const ArtifactRiskFactsWire = lazyZodSchema(() =>
  z.object({
    network_egress: z.boolean().default(false),
    filesystem: z.boolean().default(false),
    side_effects: z.boolean().default(false),
    sandbox_required: z.boolean().default(false)
  })
)
export type ArtifactRiskFacts = z.infer<typeof ArtifactRiskFactsWire>

export const NO_ARTIFACT_RISK: ArtifactRiskFacts = {
  network_egress: false,
  filesystem: false,
  side_effects: false,
  sandbox_required: false
}

const JsonObject = (): z.ZodType<Record<string, unknown>> => z.record(z.string(), z.unknown())

function envelopeShape() {
  return {
    schema: z.literal(ARTIFACT_ENVELOPE_SCHEMA),
    artifact_id: Identifier(),
    version_label: Identifier().refine((label) => !SHA256_HEX.test(label), 'Not a digest'),
    artifact_kinds: z
      .array(ArtifactKindWire)
      .min(1)
      .refine((kinds) => new Set(kinds).size === kinds.length, 'Duplicate kind'),
    blobs: z.array(ArtifactBlobWire).min(1).max(ARTIFACT_LIMITS.maxBlobs),
    capabilities: z.array(ArtifactCapabilityWire).max(ARTIFACT_LIMITS.maxCapabilities).default([]),
    bindings: z.array(ArtifactBindingWire).max(ARTIFACT_LIMITS.maxBindings).default([]),
    risk_facts: ArtifactRiskFactsWire.default(NO_ARTIFACT_RISK),
    dry_run_proof: JsonObject().nullable().optional(),
    publisher_signature: JsonObject().nullable().optional(),
    lens: JsonObject().nullable().optional()
  }
}

/** An envelope as the registry stores it; unknown fields are dropped so newer ones still parse. */
export const RemoteArtifactEnvelopeWire = lazyZodSchema(() => z.object(envelopeShape()))
export type ArtifactEnvelope = z.infer<typeof RemoteArtifactEnvelopeWire>

/** A strict envelope: unknown fields are refused, as the registry refuses them. */
export const ArtifactEnvelopeWire = lazyZodSchema(() => z.object(envelopeShape()).strict())

export type ArtifactLensView = {
  readonly title?: string
  readonly summary?: string
  readonly autoGenerated: boolean
}

/** The lens fields this client shows. Lens text comes from the publisher and is untrusted. */
export function readArtifactLens(
  lens: Record<string, unknown> | null | undefined
): ArtifactLensView {
  const text = (value: unknown, max: number): string | undefined =>
    typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : undefined
  const title = text(lens?.title, 120)
  const summary = text(lens?.summary, 500)
  return {
    ...(title ? { title } : {}),
    ...(summary ? { summary } : {}),
    autoGenerated: lens?.auto_generated !== false
  }
}

/** An identifier from any name: within the registry pattern, dashes for anything else. */
export function toArtifactIdentifier(name: string, fallback = 'artifact'): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^[^A-Za-z0-9]+/, '')
    .replace(/-{2,}/g, '-')
    .slice(0, 120)
    .replace(/[-._]+$/, '')
  return slug.length > 0 ? slug : fallback
}

/** `sha256:` and the first 12 hex digits, as the Lens and cards show a digest. */
export function shortArtifactDigest(sha256: string): string {
  return `sha256:${sha256.slice(0, 12)}`
}
