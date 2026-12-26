// The risk tier, derived from an envelope exactly as the registry derives it, so the tier a
// preview shows is the tier Discover will show. Declared facts can only raise it:
//   R0  JSON Schemas only
//   R1  static files: data, documents, pages
//   R2  something that runs (a module, skill, MCP server, archive or live binding), sandboxed
//   R3  declares network egress, filesystem access or side effects
import {
  ARTIFACT_RISK_TIERS,
  NO_ARTIFACT_RISK,
  type ArtifactEnvelope,
  type ArtifactRiskFacts,
  type ArtifactRiskTier
} from './artifact-envelope'

const EXECUTABLE_KINDS = new Set(['wasm', 'skill', 'mcp', 'bundle', 'binary'])
const EXECUTABLE_ROLES = new Set(['module', 'skill_archive', 'bundle'])
const EXECUTABLE_MEDIA = new Set([
  'application/wasm',
  'application/zip',
  'application/x-tar',
  'application/octet-stream'
])

export type DerivedArtifactRisk = {
  readonly tier: ArtifactRiskTier
  /** The declared facts with the sandbox floor the registry adds. */
  readonly facts: ArtifactRiskFacts
  /** Whether anything in the envelope runs, which alone requires a sandbox. */
  readonly executable: boolean
}

export function isExecutableArtifact(
  envelope: Pick<ArtifactEnvelope, 'artifact_kinds' | 'blobs' | 'bindings'>
): boolean {
  return (
    envelope.artifact_kinds.some((kind) => EXECUTABLE_KINDS.has(kind)) ||
    envelope.blobs.some(
      (blob) => EXECUTABLE_ROLES.has(blob.role) || EXECUTABLE_MEDIA.has(blob.media_type)
    ) ||
    envelope.bindings.some((binding) => binding.transport !== 'download')
  )
}

export function deriveArtifactRisk(
  envelope: Pick<ArtifactEnvelope, 'artifact_kinds' | 'blobs' | 'bindings' | 'risk_facts'>
): DerivedArtifactRisk {
  const declared = { ...NO_ARTIFACT_RISK, ...envelope.risk_facts }
  const executable = isExecutableArtifact(envelope)
  const declaresAccess = declared.network_egress || declared.filesystem || declared.side_effects
  const facts = {
    ...declared,
    sandbox_required: declared.sandbox_required || executable || declaresAccess
  }
  if (declaresAccess) {
    return { tier: 'R3', facts, executable }
  }
  if (facts.sandbox_required) {
    return { tier: 'R2', facts, executable }
  }
  const schemasOnly = envelope.blobs.every((blob) => blob.media_type === 'application/schema+json')
  return { tier: schemasOnly ? 'R0' : 'R1', facts, executable }
}

export function riskTierRank(tier: ArtifactRiskTier): number {
  return ARTIFACT_RISK_TIERS.indexOf(tier)
}

/** Whether an item's tier is within a `max_risk_tier` filter; an unknown tier never is. */
export function riskTierWithin(
  tier: ArtifactRiskTier | null | undefined,
  max: ArtifactRiskTier
): boolean {
  return tier !== null && tier !== undefined && riskTierRank(tier) <= riskTierRank(max)
}

/** The union of several fact sets: a bundle declares what any of its parts declares. */
export function mergeArtifactRiskFacts(facts: readonly ArtifactRiskFacts[]): ArtifactRiskFacts {
  return facts.reduce<ArtifactRiskFacts>(
    (merged, next) => ({
      network_egress: merged.network_egress || next.network_egress,
      filesystem: merged.filesystem || next.filesystem,
      side_effects: merged.side_effects || next.side_effects,
      sandbox_required: merged.sandbox_required || next.sandbox_required
    }),
    NO_ARTIFACT_RISK
  )
}
