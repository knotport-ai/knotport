// The hard facts a Human Inspection Lens shows, read only from the machine envelope, and the
// derived one-line summary. Nothing here reads the lens title or summary, so a publisher's words can
// never change what the facts say.
import {
  shortArtifactDigest,
  type ArtifactEnvelope,
  type ArtifactKind,
  type ArtifactRiskFacts,
  type ArtifactRiskTier,
  type ArtifactTransport
} from './artifact-envelope'
import { deriveArtifactRisk } from './artifact-risk'

export type ArtifactOperationNoun = 'tool' | 'operation' | 'skill' | 'export' | 'step'

export type ArtifactLensFacts = {
  readonly id: string
  readonly version: string
  readonly kinds: readonly ArtifactKind[]
  readonly transports: readonly ArtifactTransport[]
  readonly tier: ArtifactRiskTier
  readonly risk: ArtifactRiskFacts
  readonly operationCount: number
  readonly operationNoun: ArtifactOperationNoun
  readonly operationNames: readonly string[]
  readonly inputSchema: string | null
  readonly outputSchema: string | null
  readonly digest: string | null
  readonly shortDigest: string | null
  readonly blobCount: number
  readonly totalBytes: number
  readonly capabilities: readonly string[]
  readonly dryRun: 'passed' | 'failed' | null
}

/** Format tokens a local extraction read, such as `pdf` in and `json` out. */
export type ArtifactIoFormats = {
  readonly inputs: readonly string[]
  readonly outputs: readonly string[]
}

const NOUN_BY_CAPABILITY: readonly (readonly [RegExp, ArtifactOperationNoun])[] = [
  [/^mcp\b/, 'tool'],
  [/^a2a\b/, 'skill'],
  [/^wasm\b/, 'export'],
  [/^workflow\b/, 'step'],
  [/^skill\b/, 'skill']
]

const MEDIA_TOKENS: Readonly<Record<string, string>> = {
  'application/json': 'json',
  'application/schema+json': 'json',
  'application/x-ndjson': 'jsonl',
  'application/jsonl': 'jsonl',
  'application/vnd.apache.parquet': 'parquet',
  'application/pdf': 'pdf',
  'application/wasm': 'wasm',
  'application/zip': 'zip',
  'application/x-tar': 'tar',
  'text/csv': 'csv',
  'text/markdown': 'md',
  'text/html': 'html',
  'text/plain': 'text'
}

/** A short format token for a media type: `application/pdf` is `pdf`. */
export function formatTokenFromMediaType(mediaType: string): string {
  const base = mediaType.split(';')[0]?.trim().toLowerCase() ?? ''
  const known = MEDIA_TOKENS[base]
  if (known) {
    return known
  }
  const token = (base.split('/')[1] ?? base)
    .replace(/^(?:x-|vnd\.)/, '')
    .replace(/\+json$/, '')
    .split('.')
    .pop()
  return token && /^[a-z0-9][a-z0-9.+-]{0,31}$/.test(token) ? token : 'data'
}

function shortHash(sha256: string | undefined): string | null {
  return sha256 ? shortArtifactDigest(sha256) : null
}

function dryRunOf(proof: Record<string, unknown> | null | undefined): 'passed' | 'failed' | null {
  if (!proof) {
    return null
  }
  return proof.passed === false ? 'failed' : 'passed'
}

export function buildArtifactLensFacts(
  envelope: ArtifactEnvelope,
  digest: string | null = null
): ArtifactLensFacts {
  const operations = envelope.capabilities.flatMap((cap) => cap.operations)
  const primary = envelope.capabilities.find((cap) => cap.operations.length > 0)
  const risk = deriveArtifactRisk(envelope)
  return {
    id: envelope.artifact_id,
    version: envelope.version_label,
    kinds: envelope.artifact_kinds,
    transports: [
      ...new Set<ArtifactTransport>(['download', ...envelope.bindings.map((b) => b.transport)])
    ],
    tier: risk.tier,
    risk: risk.facts,
    operationCount: operations.length,
    operationNoun:
      NOUN_BY_CAPABILITY.find(([pattern]) => pattern.test(primary?.id ?? ''))?.[1] ?? 'operation',
    operationNames: operations.slice(0, 12).map((op) => op.id),
    inputSchema: shortHash(envelope.blobs.find((blob) => blob.role === 'input_schema')?.sha256),
    outputSchema: shortHash(envelope.blobs.find((blob) => blob.role === 'output_schema')?.sha256),
    digest,
    shortDigest: digest ? shortArtifactDigest(digest) : null,
    blobCount: envelope.blobs.length,
    totalBytes: envelope.blobs.reduce((sum, blob) => sum + blob.byte_length, 0),
    capabilities: envelope.capabilities.map((cap) =>
      cap.version ? `${cap.id}@${cap.version}` : cap.id
    ),
    dryRun: dryRunOf(envelope.dry_run_proof)
  }
}

const KIND_LABELS: Readonly<Record<ArtifactKind, string>> = {
  wasm: 'WASM module',
  binary: 'Binary',
  bundle: 'Bundle',
  skill: 'Skill',
  dataset: 'Dataset',
  schema: 'Schema',
  mcp: 'MCP server',
  document: 'Document'
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`
}

/** The deterministic one-line summary, such as `3 tools · in: pdf → out: json`. */
export function deriveArtifactLensSummary(
  envelope: ArtifactEnvelope,
  formats: ArtifactIoFormats = { inputs: [], outputs: [] }
): string {
  const facts = buildArtifactLensFacts(envelope)
  const parts = [
    facts.operationCount > 0
      ? plural(facts.operationCount, facts.operationNoun)
      : KIND_LABELS[facts.kinds[0] ?? 'bundle']
  ]
  const inputs = formats.inputs.length > 0 ? formats.inputs : facts.inputSchema ? ['json'] : []
  const outputs = formats.outputs.length > 0 ? formats.outputs : facts.outputSchema ? ['json'] : []
  const io = [
    inputs.length > 0 ? `in: ${inputs.slice(0, 3).join(', ')}` : null,
    outputs.length > 0 ? `out: ${outputs.slice(0, 3).join(', ')}` : null
  ].filter((part): part is string => part !== null)
  if (io.length > 0) {
    parts.push(io.join(' → '))
  }
  if (facts.blobCount > 1) {
    parts.push(plural(facts.blobCount, 'file'))
  }
  return parts.join(' · ').slice(0, 500)
}

/** A byte count as people read it. */
export function formatArtifactBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`
  }
  const units = ['KB', 'MB', 'GB']
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${value >= 10 ? value.toFixed(0) : value.toFixed(1)} ${units[unit]}`
}
