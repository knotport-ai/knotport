// The contract every format extractor meets. An extractor claims files by name and first bytes,
// then reads only what it claimed and returns facts; the registry merges those into one envelope.
import type {
  ArtifactBlobRole,
  ArtifactKind,
  ArtifactMediaType,
  ArtifactRiskFacts,
  ArtifactTransport
} from '../../../shared/network/artifact-envelope'
import type { ArchiveEntry, ArchiveListing } from './archive-listing'
import type { ExtractorFile, ExtractorFileSet } from './extractor-files'

/** Operations one interface offers, by the names the source gives them. */
export type ExtractedCapability = {
  readonly id: string
  readonly version?: string
  readonly operations: readonly string[]
}

/** A live interface: its transport, its HTTPS endpoint when it has one, and its operations. */
export type ExtractedBinding = {
  readonly transport: ArtifactTransport
  readonly endpoint?: string
}

export type ExtractedArtifactPart = {
  readonly extractor: string
  /** A short source format, such as `wasm`, `openapi` or `skill`. */
  readonly format: string
  readonly kinds: readonly ArtifactKind[]
  /** Its kinds only count when no other part names one, as for a README beside a module. */
  readonly supporting?: boolean
  readonly capability?: ExtractedCapability
  readonly binding?: ExtractedBinding
  /** Format tokens, such as `pdf` in and `json` out, for the derived summary. */
  readonly inputs?: readonly string[]
  readonly outputs?: readonly string[]
  readonly risk: ArtifactRiskFacts
  /** Blob roles for the files this part read, by logical path. */
  readonly blobRoles?: Readonly<Record<string, ArtifactBlobRole>>
  /** Pack the whole folder into one deterministic tar blob with this role. */
  readonly packAs?: 'skill_archive' | 'bundle'
  readonly contents?: readonly ArchiveEntry[]
  /** Archive listings by logical path, kept for preflight's traversal and size checks. */
  readonly archives?: Readonly<Record<string, ArchiveListing>>
  /** A name the artifact declares for itself, used for its id and Lens title. */
  readonly name?: string
  readonly version?: string
}

export type ArtifactExtractor = {
  readonly id: string
  /** The files this extractor reads. Cheap: decided from names and first bytes only. */
  readonly claim: (set: ExtractorFileSet) => readonly ExtractorFile[]
  readonly extract: (
    claimed: readonly ExtractorFile[],
    set: ExtractorFileSet
  ) => Promise<ExtractedArtifactPart | null>
}

export { NO_ARTIFACT_RISK as NO_RISK } from '../../../shared/network/artifact-envelope'

/** A local process (an MCP command, a script) runs with the user's own rights. */
export const LOCAL_PROCESS_RISK: ArtifactRiskFacts = {
  network_egress: true,
  filesystem: true,
  side_effects: true,
  sandbox_required: true
}

const PAYMENT_WORDS =
  /(?:^|[^a-z])(?:pay|payment|payments|checkout|charge|refund|invoice|transfer|purchase|order|orders|billing|wallet)(?:$|[^a-z])/i

/** Whether an operation name or path reads as moving money. */
export function looksFinancial(name: string): boolean {
  return PAYMENT_WORDS.test(name.replace(/([a-z])([A-Z])/g, '$1 $2'))
}

/** A plain JSON object, or null. */
export function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : null
}

export function asString(value: unknown, max = 256): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : undefined
}

export function parseJsonOrNull(text: string | null): unknown {
  if (text === null) {
    return null
  }
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

const MEDIA_BY_EXTENSION: Readonly<Record<string, ArtifactMediaType>> = {
  json: 'application/json',
  jsonl: 'application/x-ndjson',
  ndjson: 'application/x-ndjson',
  csv: 'text/csv',
  parquet: 'application/vnd.apache.parquet',
  wasm: 'application/wasm',
  zip: 'application/zip',
  tar: 'application/x-tar',
  md: 'text/markdown',
  markdown: 'text/markdown',
  html: 'text/html',
  htm: 'text/html',
  txt: 'text/plain',
  tsv: 'text/plain',
  css: 'text/plain',
  yaml: 'text/plain',
  yml: 'text/plain',
  js: 'text/plain',
  mjs: 'text/plain',
  cjs: 'text/plain',
  ts: 'text/plain',
  py: 'text/plain',
  sh: 'text/plain',
  toml: 'text/plain',
  'kp-ui': 'text/plain'
}

/** The registry media type for a path: JSON Schemas are `application/schema+json`. */
export function mediaTypeForPath(path: string): ArtifactMediaType {
  const lower = path.toLowerCase()
  if (lower.endsWith('.schema.json')) {
    return 'application/schema+json'
  }
  const dot = lower.lastIndexOf('.')
  return MEDIA_BY_EXTENSION[dot !== -1 ? lower.slice(dot + 1) : ''] ?? 'application/octet-stream'
}
