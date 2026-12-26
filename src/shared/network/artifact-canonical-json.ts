// RFC 8785 canonical JSON and the manifest digest. The digest covers the machine envelope exactly as
// the registry normalizes it (defaults filled, `lens`, `blob_id` and `publisher_signature` left out,
// array order kept), so the digest shown before publishing is the one the registry returns.
// Hashing uses Web Crypto, which the main process and the renderer both have.
import {
  ARTIFACT_LIMITS,
  ArtifactEnvelopeWire,
  NO_ARTIFACT_RISK,
  type ArtifactEnvelope
} from './artifact-envelope'
import { assertArtifactEnvelopeRules } from './artifact-envelope-rules'

export class CanonicalJsonError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CanonicalJsonError'
  }
}

function canonicalValue(value: unknown, depth: number): string | undefined {
  if (depth > 64) {
    throw new CanonicalJsonError('JSON nests too deeply to canonicalize')
  }
  if (value === null) {
    return 'null'
  }
  switch (typeof value) {
    case 'undefined':
    case 'function':
    case 'symbol':
      return undefined
    case 'boolean':
      return value ? 'true' : 'false'
    case 'number':
      if (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value))) {
        throw new CanonicalJsonError('JSON numbers must be finite, interoperable values')
      }
      return JSON.stringify(value)
    case 'string':
      return JSON.stringify(value)
    case 'bigint':
      throw new CanonicalJsonError('JSON cannot hold a bigint')
    case 'object':
      break
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalValue(item, depth + 1) ?? 'null').join(',')}]`
  }
  const members: string[] = []
  // Default sort compares UTF-16 code units, which is the order RFC 8785 requires.
  for (const key of Object.keys(value).sort()) {
    const member = canonicalValue(Reflect.get(value, key), depth + 1)
    if (member !== undefined) {
      members.push(`${JSON.stringify(key)}:${member}`)
    }
  }
  return `{${members.join(',')}}`
}

/** The RFC 8785 canonical text of a JSON value. */
export function canonicalJson(value: unknown): string {
  return canonicalValue(value, 0) ?? 'null'
}

function toHex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** Lowercase hex SHA-256 of UTF-8 text or raw bytes. */
export async function sha256Hex(input: string | Uint8Array): Promise<string> {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input
  // A view over a larger or shared buffer is copied so only its own bytes are hashed.
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return toHex(await globalThis.crypto.subtle.digest('SHA-256', copy))
}

/** The machine envelope the digest covers, with every default the registry fills written out. */
export function machineArtifactEnvelope(envelope: ArtifactEnvelope): Record<string, unknown> {
  return {
    schema: envelope.schema,
    artifact_id: envelope.artifact_id,
    version_label: envelope.version_label,
    artifact_kinds: envelope.artifact_kinds,
    blobs: envelope.blobs.map((blob) => ({
      role: blob.role,
      logical_path: blob.logical_path,
      sha256: blob.sha256,
      media_type: blob.media_type,
      byte_length: blob.byte_length
    })),
    capabilities: envelope.capabilities.map((capability) => ({
      id: capability.id,
      ...(capability.version ? { version: capability.version } : {}),
      operations: capability.operations.map((operation) => ({
        id: operation.id,
        ...(operation.input_schema_hash ? { input_schema_hash: operation.input_schema_hash } : {}),
        ...(operation.output_schema_hash
          ? { output_schema_hash: operation.output_schema_hash }
          : {})
      }))
    })),
    bindings: envelope.bindings.map((binding) => ({
      transport: binding.transport,
      ...(binding.endpoint ? { endpoint: binding.endpoint } : {}),
      operations: binding.operations
    })),
    risk_facts: { ...NO_ARTIFACT_RISK, ...envelope.risk_facts },
    dry_run_proof: envelope.dry_run_proof ?? null,
    publisher_signature: null
  }
}

export type CanonicalArtifactEnvelope = {
  readonly envelope: ArtifactEnvelope
  /** Canonical text of the machine envelope, which the digest covers. */
  readonly canonical: string
  readonly digest: string
  readonly byteLength: number
}

/** Validates an envelope against the registry contract, then digests its machine part. */
export async function canonicalizeArtifactEnvelope(
  input: unknown
): Promise<CanonicalArtifactEnvelope> {
  const envelope = ArtifactEnvelopeWire.parse(input)
  assertArtifactEnvelopeRules(envelope)
  const byteLength = new TextEncoder().encode(JSON.stringify(envelope)).byteLength
  if (byteLength > ARTIFACT_LIMITS.maxEnvelopeBytes) {
    throw new CanonicalJsonError(
      `The envelope is ${byteLength} bytes; the registry accepts at most ${ARTIFACT_LIMITS.maxEnvelopeBytes}`
    )
  }
  const canonical = canonicalJson(machineArtifactEnvelope(envelope))
  return { envelope, canonical, digest: await sha256Hex(canonical), byteLength }
}

/** The manifest digest of an envelope, as the registry computes it. */
export async function digestArtifactEnvelope(input: unknown): Promise<string> {
  return (await canonicalizeArtifactEnvelope(input)).digest
}
