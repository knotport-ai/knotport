// The extractor registry: runs every format extractor over a dropped file, folder or pasted text in
// a fixed order and merges what they found into one `com.knotport.artifact/1` envelope. No step
// reads human prose to decide a fact, so the same input always yields the same envelope and digest.
import { canonicalizeArtifactEnvelope } from '../../../shared/network/artifact-canonical-json'
import {
  ARTIFACT_ENVELOPE_SCHEMA,
  ArtifactEnvelopeWire,
  isArtifactIdentifier,
  isSha256Hex,
  toArtifactIdentifier,
  type ArtifactEnvelope
} from '../../../shared/network/artifact-envelope'
import { deriveArtifactLensSummary } from '../../../shared/network/artifact-lens-facts'
import {
  deriveArtifactRisk,
  mergeArtifactRiskFacts,
  type DerivedArtifactRisk
} from '../../../shared/network/artifact-risk'
import { agentCardExtractor } from './agent-card-extractor'
import { archiveExtractor } from './archive-extractor'
import type { ArchiveEntry, ArchiveListing } from './archive-listing'
import {
  assembleBlobs,
  assembleCapabilities,
  assembleKinds,
  bindSchemas,
  type ArtifactBlobSource
} from './assemble-artifact-parts'
import { datasetExtractor } from './dataset-extractor'
import { documentExtractor } from './document-extractor'
import {
  collectExtractorFiles,
  inlineExtractorFiles,
  type ExtractorFileSet
} from './extractor-files'
import type { ArtifactExtractor, ExtractedArtifactPart } from './extractor-types'
import { classifyInlineArtifactText, MAX_INLINE_BYTES } from './inline-artifact-text'
import { mergeManifestIntoEnvelope } from './manifest-overlay'
import { mcpExtractor } from './mcp-extractor'
import { openApiExtractor } from './openapi-extractor'
import { schemaExtractor } from './schema-extractor'
import { skillExtractor } from './skill-extractor'
import { wasmExtractor } from './wasm-extractor'

/** In priority order: the first part that names a kind, id or version wins those. */
export const ARTIFACT_EXTRACTORS: readonly ArtifactExtractor[] = [
  skillExtractor,
  agentCardExtractor,
  mcpExtractor,
  openApiExtractor,
  wasmExtractor,
  archiveExtractor,
  datasetExtractor,
  schemaExtractor,
  documentExtractor
]

export const DEFAULT_ARTIFACT_VERSION = '0.1.0'

export type ArtifactExtractTarget =
  | { readonly kind: 'path'; readonly path: string }
  | { readonly kind: 'inline'; readonly text: string; readonly name?: string }
  | { readonly kind: 'files'; readonly set: ExtractorFileSet }

export type ArtifactExtractOptions = {
  readonly artifactId?: string
  readonly versionLabel?: string
  readonly title?: string
  readonly summary?: string
  /** An envelope the publisher supplied; blobs still come from the bytes, and facts only add. */
  readonly manifest?: unknown
}

/** What extraction read that the envelope does not carry: for the preview, never published. */
export type ArtifactAnalysis = {
  readonly formats: readonly string[]
  readonly inputs: readonly string[]
  readonly outputs: readonly string[]
  readonly contents: readonly ArchiveEntry[]
  readonly packed: 'skill_archive' | 'bundle' | null
  readonly omitted: readonly string[]
}

export type ArtifactExtraction = {
  readonly envelope: ArtifactEnvelope
  readonly canonical: string
  readonly digest: string
  readonly risk: DerivedArtifactRisk
  readonly analysis: ArtifactAnalysis
  readonly fileSet: ExtractorFileSet
  readonly archives: Readonly<Record<string, ArchiveListing>>
  readonly blobSources: ReadonlyMap<string, ArtifactBlobSource>
}

const EMPTY_SET: ExtractorFileSet = {
  rootName: 'manifest',
  isDirectory: false,
  files: [],
  skipped: [],
  truncated: false
}

function validLabel(value: string | undefined): string | undefined {
  return value && isArtifactIdentifier(value) && !isSha256Hex(value) ? value : undefined
}

async function resolveTarget(
  target: ArtifactExtractTarget
): Promise<{ set: ExtractorFileSet; manifest?: unknown }> {
  if (target.kind === 'path') {
    return { set: await collectExtractorFiles(target.path) }
  }
  if (target.kind === 'files') {
    return { set: target.set }
  }
  if (new TextEncoder().encode(target.text).byteLength > MAX_INLINE_BYTES) {
    throw new Error('Pasted text is larger than 2 MB; publish it as a file instead.')
  }
  const inline = classifyInlineArtifactText(target.text, target.name)
  return inline.kind === 'manifest'
    ? { set: EMPTY_SET, manifest: inline.manifest }
    : { set: inlineExtractorFiles(inline.name, target.text) }
}

async function runExtractors(set: ExtractorFileSet): Promise<ExtractedArtifactPart[]> {
  const parts: ExtractedArtifactPart[] = []
  for (const extractor of ARTIFACT_EXTRACTORS) {
    const claimed = extractor.claim(set)
    const part = claimed.length > 0 ? await extractor.extract(claimed, set) : null
    if (part) {
      parts.push(part)
    }
  }
  return parts
}

/** Extracts, merges and canonicalizes the envelope for one dropped item. */
export async function extractArtifactEnvelope(
  target: ArtifactExtractTarget,
  options: ArtifactExtractOptions = {}
): Promise<ArtifactExtraction> {
  const { set, manifest: pasted } = await resolveTarget(target)
  const parts = await runExtractors(set)
  const leading = parts.filter((part) => !part.supporting)
  const declaredName = [...leading, ...parts].find((part) => part.name)?.name
  const artifactId = toArtifactIdentifier(
    options.artifactId ?? declaredName ?? set.rootName.replace(/\.[^.]+(?:\.gz)?$/, '')
  )
  const blobs = set.files.length > 0 ? await assembleBlobs(parts, set, artifactId) : null
  const { capabilities, bindings } = assembleCapabilities(parts)
  const extracted: ArtifactEnvelope | null =
    blobs && blobs.blobs.length > 0
      ? {
          schema: ARTIFACT_ENVELOPE_SCHEMA,
          artifact_id: artifactId,
          version_label:
            validLabel(leading.map((part) => part.version).find(validLabel)) ??
            DEFAULT_ARTIFACT_VERSION,
          artifact_kinds: assembleKinds(parts, set),
          blobs: blobs.blobs,
          capabilities: bindSchemas(capabilities, blobs.blobs),
          bindings,
          risk_facts: mergeArtifactRiskFacts(parts.map((part) => part.risk))
        }
      : null
  const manifest = options.manifest ?? pasted
  if (!extracted && manifest === undefined) {
    throw new Error('Nothing here can be published: every file is empty or outside the folder.')
  }
  const overlaid =
    manifest !== undefined
      ? mergeManifestIntoEnvelope(extracted, ArtifactEnvelopeWire.parse(manifest))
      : extracted
  if (!overlaid) {
    throw new Error('Nothing here can be published.')
  }
  const formats = {
    inputs: [...new Set(parts.flatMap((p) => p.inputs ?? []))],
    outputs: [...new Set(parts.flatMap((p) => p.outputs ?? []))]
  }
  const named: ArtifactEnvelope = {
    ...overlaid,
    ...(options.artifactId ? { artifact_id: artifactId } : {}),
    ...(validLabel(options.versionLabel) ? { version_label: options.versionLabel } : {})
  }
  const existing = named.lens && typeof named.lens === 'object' ? named.lens : null
  const ownSummary =
    options.summary?.trim() ||
    (existing?.auto_generated === false && typeof existing.summary === 'string'
      ? existing.summary
      : undefined)
  const title =
    options.title?.trim() ||
    (typeof existing?.title === 'string' ? existing.title : undefined) ||
    declaredName?.slice(0, 120)
  const envelope: ArtifactEnvelope = {
    ...named,
    lens: {
      ...(title ? { title: title.slice(0, 120) } : {}),
      summary: (ownSummary ?? deriveArtifactLensSummary(named, formats)).slice(0, 500),
      auto_generated: !ownSummary
    }
  }
  const canonical = await canonicalizeArtifactEnvelope(envelope)
  return {
    envelope: canonical.envelope,
    canonical: canonical.canonical,
    digest: canonical.digest,
    risk: deriveArtifactRisk(canonical.envelope),
    analysis: {
      formats: parts.map((part) => part.format),
      ...formats,
      contents: blobs?.contents ?? [],
      packed: blobs?.packed ?? null,
      omitted: blobs?.omitted ?? []
    },
    fileSet: set,
    archives: Object.assign({}, ...parts.map((part) => part.archives ?? {})),
    blobSources: blobs?.sources ?? new Map()
  }
}
