import { describe, expect, it, vi } from 'vitest'
import {
  claudeTurnTokenUsageReport,
  codexThreadTokenUsageReport,
  recordStructuredAgentTokenUsage
} from './structured-agent-token-usage'
import { OrchestrationDb } from '../../orchestration/db/orchestration-db'

const SESSION = '44444444-4444-4444-8444-444444444444'

describe('structured agent token usage reports', () => {
  it('reads a Claude result frame as one turn with all four counts', () => {
    expect(
      claudeTurnTokenUsageReport({
        type: 'message',
        sessionId: SESSION,
        message: {
          type: 'result',
          subtype: 'success',
          uuid: 'result-uuid',
          usage: {
            input_tokens: 12,
            output_tokens: 340,
            cache_read_input_tokens: 9000,
            cache_creation_input_tokens: 1500
          }
        }
      })
    ).toEqual({
      knotportSessionId: SESSION,
      sessionKey: SESSION,
      source: 'claude-structured',
      mode: 'delta',
      counts: {
        input_tokens: 12,
        output_tokens: 340,
        cached_input_tokens: 9000,
        cache_write_input_tokens: 1500
      },
      reportId: 'result-uuid'
    })
  })

  it('ignores Claude frames that are not results or report no usage', () => {
    const assistant = {
      type: 'message' as const,
      sessionId: SESSION,
      message: { type: 'assistant', usage: { input_tokens: 5 } }
    }
    expect(claudeTurnTokenUsageReport(assistant)).toBeNull()
    expect(
      claudeTurnTokenUsageReport({
        type: 'message',
        sessionId: SESSION,
        message: { type: 'result', usage: { input_tokens: 0, output_tokens: 0 } }
      })
    ).toBeNull()
    expect(
      claudeTurnTokenUsageReport({ type: 'prompt-cancelled', sessionId: SESSION, promptKey: 'k' })
    ).toBeNull()
  })

  it('reads a Codex thread total, splitting cache hits out of input', () => {
    expect(
      codexThreadTokenUsageReport({
        type: 'notification',
        sessionId: SESSION,
        threadId: 'thread-1',
        method: 'thread/tokenUsage/updated',
        params: {
          threadId: 'thread-1',
          tokenUsage: {
            total: {
              inputTokens: 5000,
              cachedInputTokens: 3000,
              outputTokens: 400,
              reasoningOutputTokens: 100,
              totalTokens: 5400
            },
            last: { inputTokens: 900, cachedInputTokens: 800, outputTokens: 50, totalTokens: 950 }
          }
        }
      })
    ).toEqual({
      knotportSessionId: SESSION,
      sessionKey: `${SESSION}:thread-1`,
      source: 'codex-structured',
      mode: 'cumulative',
      counts: {
        input_tokens: 2000,
        output_tokens: 400,
        cached_input_tokens: 3000,
        cache_write_input_tokens: 0
      }
    })
  })

  it('ignores other Codex notifications and empty totals', () => {
    const base = { type: 'notification' as const, sessionId: SESSION, threadId: 'thread-1' }
    expect(
      codexThreadTokenUsageReport({ ...base, method: 'turn/completed', params: {} })
    ).toBeNull()
    expect(
      codexThreadTokenUsageReport({
        ...base,
        method: 'thread/tokenUsage/updated',
        params: { tokenUsage: { total: { inputTokens: 0, outputTokens: 0 } } }
      })
    ).toBeNull()
  })

  it('never throws into the session when recording fails or no database is open', () => {
    const logger = { warn: vi.fn() }
    const report = claudeTurnTokenUsageReport({
      type: 'message',
      sessionId: SESSION,
      message: { type: 'result', usage: { output_tokens: 3 } }
    })
    if (!report) {
      throw new Error('expected a report')
    }
    recordStructuredAgentTokenUsage(null, report, logger)
    const db = new OrchestrationDb(':memory:')
    db.close()
    expect(() => recordStructuredAgentTokenUsage(db, report, logger)).not.toThrow()
    expect(logger.warn).toHaveBeenCalledWith('dispatch token usage was not recorded', {
      scope: 'dispatch-token-usage',
      error: expect.anything()
    })
  })
})
