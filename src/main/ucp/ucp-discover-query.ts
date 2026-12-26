// The Knotport Network discover query: text and taxonomy filters, plus the machine filters the
// artifact registry indexes (kind, transport, schema hashes and the highest risk tier to show).
import type { ArtifactRiskTier } from '../../shared/network/artifact-envelope'

export type UcpDiscoverQuery = {
  q?: string
  kind?: string
  capability?: string
  tag?: string
  category?: string
  scope?: 'public' | 'contacts' | 'groups' | 'all'
  onlineOnly?: boolean
  limit?: number
  offset?: number
  artifactKind?: string
  transport?: string
  inputSchemaHash?: string
  outputSchemaHash?: string
  maxRiskTier?: ArtifactRiskTier
}

const STRING_PARAMS = [
  ['q', 'q'],
  ['kind', 'kind'],
  ['capability', 'capability'],
  ['tag', 'tag'],
  ['category', 'category'],
  ['scope', 'scope'],
  ['artifactKind', 'artifact_kind'],
  ['transport', 'transport'],
  ['inputSchemaHash', 'input_schema_hash'],
  ['outputSchemaHash', 'output_schema_hash'],
  ['maxRiskTier', 'max_risk_tier']
] as const satisfies readonly (readonly [keyof UcpDiscoverQuery, string])[]

export function discoverSearchParams(query: UcpDiscoverQuery): URLSearchParams {
  const params = new URLSearchParams()
  for (const [key, name] of STRING_PARAMS) {
    const value = query[key]
    if (value) {
      params.set(name, value)
    }
  }
  if (query.onlineOnly) {
    params.set('online_only', 'true')
  }
  if (query.limit !== undefined) {
    params.set('limit', String(query.limit))
  }
  if (query.offset !== undefined) {
    params.set('offset', String(query.offset))
  }
  return params
}
