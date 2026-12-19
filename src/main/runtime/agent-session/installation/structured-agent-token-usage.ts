import type { ClaudeStructuredSessionEvent } from '../../../claude/structured/lifecycle/claude-structured-session-event'
import type { CodexStructuredSessionEvent } from '../../../codex/structured/session-lifecycle/codex-structured-session-state'
import { claudeTokenUsage } from '../../../claude/context-usage/claude-context-usage'
import { CODEX_TOKEN_USAGE_METHOD } from '../../../codex/structured/background-work/codex-subagent-activity'
import {
  recordAgentTokenUsage,
  type AgentTokenUsageReport
} from '../../orchestration/db/token-usage/dispatch-token-usage-store'
import type { OrchestrationDb } from '../../orchestration/db/orchestration-db'
import type { StructuredAgentSessionLogger } from '../../../native-chat/agent-session-wire/host/structured-agent-session-logger'

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : null
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0
}

/** A root Claude `result` frame carries the finished turn's usage: one delta per turn. */
export function claudeTurnTokenUsageReport(
  event: ClaudeStructuredSessionEvent
): AgentTokenUsageReport | null {
  if (event.type !== 'message' || event.message.type !== 'result') {
    return null
  }
  const usage = claudeTokenUsage(event.message.usage)
  if (!usage) {
    return null
  }
  const uuid = event.message.uuid
  return {
    knotportSessionId: event.sessionId,
    sessionKey: event.sessionId,
    source: 'claude-structured',
    mode: 'delta',
    counts: {
      input_tokens: usage.inputTokens,
      output_tokens: usage.outputTokens,
      cached_input_tokens: usage.cacheReadInputTokens,
      cache_write_input_tokens: usage.cacheCreationInputTokens
    },
    reportId: typeof uuid === 'string' && uuid.length > 0 ? uuid : null
  }
}

/** Codex reports each thread's running total; helper threads keep their own key under the session. */
export function codexThreadTokenUsageReport(
  event: CodexStructuredSessionEvent
): AgentTokenUsageReport | null {
  if (event.type !== 'notification' || event.method !== CODEX_TOKEN_USAGE_METHOD) {
    return null
  }
  const total = record(record(record(event.params)?.tokenUsage)?.total)
  if (!total) {
    return null
  }
  const input = count(total.inputTokens)
  const cached = Math.min(input, count(total.cachedInputTokens))
  const output = count(total.outputTokens)
  if (input + output === 0) {
    return null
  }
  return {
    knotportSessionId: event.sessionId,
    sessionKey: `${event.sessionId}:${event.threadId}`,
    source: 'codex-structured',
    mode: 'cumulative',
    // Codex counts cache hits inside input; split them out as the telemetry rollups do.
    counts: {
      input_tokens: input - cached,
      output_tokens: output,
      cached_input_tokens: cached,
      cache_write_input_tokens: 0
    }
  }
}

/** Accounting never interrupts the session: an unopened database or failed write drops the report. */
export function recordStructuredAgentTokenUsage(
  db: OrchestrationDb | null,
  report: AgentTokenUsageReport,
  logger: Pick<StructuredAgentSessionLogger, 'warn'>
): void {
  if (!db) {
    return
  }
  try {
    recordAgentTokenUsage(db, report)
  } catch (error) {
    logger.warn('dispatch token usage was not recorded', { scope: 'dispatch-token-usage', error })
  }
}
