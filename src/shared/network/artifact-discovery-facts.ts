// The machine facts a Discover card shows for a published artifact. Every value comes from the
// search result's registry fields, never from the publisher's prose.
import type { DiscoveryItem } from '../ucp/ucp-wire'
import {
  ARTIFACT_KINDS,
  isSha256Hex,
  shortArtifactDigest,
  type ArtifactKind,
  type ArtifactRiskTier
} from './artifact-envelope'

export type ArtifactDeclaredAccess = 'network' | 'files' | 'sideEffects'

export type ArtifactDiscoveryFacts = {
  identifier: string
  version: string | null
  digest: string | null
  kinds: ArtifactKind[]
  transports: string[]
  tier: ArtifactRiskTier | null
  declared: ArtifactDeclaredAccess[]
  sandboxed: boolean
  inputSchema: string | null
  outputSchema: string | null
}

/** Whether a search result is a versioned artifact rather than a page or store listing. */
export function isArtifactDiscoveryItem(item: DiscoveryItem): boolean {
  return Boolean(item.latest_version_label) || (item.artifact_kinds ?? []).length > 0
}

function shortHash(value: string | null | undefined): string | null {
  const hex =
    value
      ?.trim()
      .replace(/^sha256:/i, '')
      .toLowerCase() ?? ''
  return isSha256Hex(hex) ? shortArtifactDigest(hex) : null
}

function identifierOf(item: DiscoveryItem): string {
  const declared = item.metadata?.artifact_id
  if (typeof declared === 'string' && declared.trim()) {
    return declared.trim()
  }
  const slug = item.canonical_uri.split('/').findLast(Boolean)
  return slug && !slug.includes(':') ? slug : item.title
}

export function readArtifactDiscoveryFacts(item: DiscoveryItem): ArtifactDiscoveryFacts {
  const facts = item.risk_facts
  const declared: ArtifactDeclaredAccess[] = [
    ...(facts?.network_egress ? (['network'] as const) : []),
    ...(facts?.filesystem ? (['files'] as const) : []),
    ...(facts?.side_effects ? (['sideEffects'] as const) : [])
  ]
  return {
    identifier: identifierOf(item),
    version: item.latest_version_label?.trim() || null,
    digest: shortHash(item.latest_manifest_digest),
    kinds: ARTIFACT_KINDS.filter((kind) => (item.artifact_kinds ?? []).includes(kind)),
    transports: [...new Set(item.interface_transports ?? [])],
    tier: item.risk_tier ?? null,
    declared,
    sandboxed: facts?.sandbox_required ?? false,
    inputSchema: shortHash(item.input_schema_hash),
    outputSchema: shortHash(item.output_schema_hash)
  }
}

/** One plain line for a Bot brief: kinds, version, digest and tier. */
export function artifactDiscoveryBriefLine(facts: ArtifactDiscoveryFacts): string {
  return [
    facts.identifier,
    facts.kinds.join('+') || null,
    facts.version ? `@${facts.version}` : null,
    facts.digest,
    facts.tier
  ]
    .filter((part): part is string => Boolean(part))
    .join(' · ')
}
