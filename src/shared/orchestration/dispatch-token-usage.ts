import type { AgentTokenCounts } from '../telemetry/schemas/telemetry-agent-token-usage-schema'

/** Live agent backends whose provider frames feed per-Dispatch token accounting. */
export const DISPATCH_TOKEN_USAGE_SOURCES = ['claude-structured', 'codex-structured'] as const
export type DispatchTokenUsageSource = (typeof DISPATCH_TOKEN_USAGE_SOURCES)[number]

export type DispatchTokenCountField = keyof AgentTokenCounts

/** Count fields a source never reports, so a zero there means unknown rather than none. */
export const DISPATCH_TOKEN_USAGE_UNREPORTED_FIELDS: Record<
  DispatchTokenUsageSource,
  readonly DispatchTokenCountField[]
> = {
  // Claude result frames carry input, output, cache reads and cache writes for each turn.
  'claude-structured': [],
  // Codex thread totals carry cached input but no cache-write figure.
  'codex-structured': ['cache_write_input_tokens']
}

export function isDispatchTokenUsageSource(value: unknown): value is DispatchTokenUsageSource {
  return DISPATCH_TOKEN_USAGE_SOURCES.some((source) => source === value)
}

/** Tokens one agent session (or one provider thread inside it) spent on a Dispatch. */
export type DispatchSessionTokenUsage = AgentTokenCounts & {
  session_key: string
  source: DispatchTokenUsageSource
  /** Usage reports folded in; one per Claude turn, one per Codex thread-total update. */
  reports: number
  updated_at: string
}

/** Accumulated token usage of one Dispatch across every session and turn that worked on it. */
export type DispatchTokenUsage = AgentTokenCounts & {
  dispatch_id: string
  reports: number
  sources: DispatchTokenUsageSource[]
  /** Fields at least one contributing source does not report; their sums are lower bounds. */
  unreported_fields: DispatchTokenCountField[]
  updated_at: string
  sessions: DispatchSessionTokenUsage[]
}

export const EMPTY_AGENT_TOKEN_COUNTS: AgentTokenCounts = Object.freeze({
  input_tokens: 0,
  output_tokens: 0,
  cached_input_tokens: 0,
  cache_write_input_tokens: 0
})

export const AGENT_TOKEN_COUNT_FIELDS: readonly DispatchTokenCountField[] = [
  'input_tokens',
  'output_tokens',
  'cached_input_tokens',
  'cache_write_input_tokens'
]

/** Dispatch totals without the per-session rows, for compact views. */
export type DispatchTokenUsageSummary = Omit<DispatchTokenUsage, 'dispatch_id' | 'sessions'>

export function summarizeDispatchTokenUsage(usage: DispatchTokenUsage): DispatchTokenUsageSummary {
  const { dispatch_id: _dispatchId, sessions: _sessions, ...summary } = usage
  return summary
}

/** `in=1200 out=300 cached=5000 cache_write=?`, with `?` for fields a source never reports. */
export function formatDispatchTokenUsage(usage: DispatchTokenUsageSummary): string {
  const value = (field: DispatchTokenCountField) =>
    usage.unreported_fields.includes(field) && usage[field] === 0 ? '?' : String(usage[field])
  return [
    `in=${value('input_tokens')}`,
    `out=${value('output_tokens')}`,
    `cached=${value('cached_input_tokens')}`,
    `cache_write=${value('cache_write_input_tokens')}`
  ].join(' ')
}
