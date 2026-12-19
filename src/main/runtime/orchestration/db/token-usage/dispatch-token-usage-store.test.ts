import { afterEach, describe, expect, it } from 'vitest'
import { OrchestrationDb } from '../orchestration-db'
import {
  SETTLED_DISPATCH_USAGE_GRACE_MS,
  recordAgentTokenUsage,
  type AgentTokenUsageReport
} from './dispatch-token-usage-store'
import { readDispatchTokenUsage } from './dispatch-token-usage-read'
import { toSqliteUtcTimestamp } from '../utc-timestamp'

const SESSION = '22222222-2222-4222-8222-222222222222'
const OTHER_SESSION = '33333333-3333-4333-8333-333333333333'
const NOW = Date.parse('2026-12-01T12:00:00Z')

const open: OrchestrationDb[] = []
afterEach(() => {
  for (const db of open.splice(0)) {
    db.close()
  }
})

function newDb(): OrchestrationDb {
  const db = new OrchestrationDb(':memory:')
  open.push(db)
  return db
}

function assignDispatch(db: OrchestrationDb, session: string, spec = 'Usage work'): string {
  const { dispatch } = db.createStartingWorkerDispatch({
    creator: { kind: 'system' },
    maxDepth: 10,
    startOptions: {},
    taskSpec: spec,
    taskRunId: 'run_legacy_local'
  })
  db.db
    .prepare(
      `UPDATE dispatch_contexts SET assignee_knotport_session_id = ?, status = 'dispatched'
        WHERE id = ?`
    )
    .run(session, dispatch.id)
  return dispatch.id
}

function settle(db: OrchestrationDb, dispatchId: string, completedAtMs: number): void {
  db.db
    .prepare(`UPDATE dispatch_contexts SET status = 'completed', completed_at = ? WHERE id = ?`)
    .run(toSqliteUtcTimestamp(completedAtMs), dispatchId)
}

function claudeTurn(
  counts: Partial<AgentTokenUsageReport['counts']>,
  reportId: string | null = null,
  session = SESSION
): AgentTokenUsageReport {
  return {
    knotportSessionId: session,
    sessionKey: session,
    source: 'claude-structured',
    mode: 'delta',
    counts: {
      input_tokens: 0,
      output_tokens: 0,
      cached_input_tokens: 0,
      cache_write_input_tokens: 0,
      ...counts
    },
    reportId
  }
}

function codexTotal(
  thread: string,
  input: number,
  output: number,
  cached: number,
  session = SESSION
): AgentTokenUsageReport {
  return {
    knotportSessionId: session,
    sessionKey: `${session}:${thread}`,
    source: 'codex-structured',
    mode: 'cumulative',
    counts: {
      input_tokens: input,
      output_tokens: output,
      cached_input_tokens: cached,
      cache_write_input_tokens: 0
    }
  }
}

describe('per-Dispatch token usage accumulation', () => {
  it('sums Claude turn deltas across turns and ignores a repeated frame', () => {
    const db = newDb()
    const dispatchId = assignDispatch(db, SESSION)

    expect(
      recordAgentTokenUsage(
        db,
        claudeTurn(
          {
            input_tokens: 10,
            output_tokens: 200,
            cached_input_tokens: 5000,
            cache_write_input_tokens: 700
          },
          'result-1'
        ),
        NOW
      )
    ).toBe(dispatchId)
    recordAgentTokenUsage(
      db,
      claudeTurn({ input_tokens: 4, output_tokens: 90, cached_input_tokens: 5600 }, 'result-1'),
      NOW
    )
    recordAgentTokenUsage(
      db,
      claudeTurn({ input_tokens: 4, output_tokens: 90, cached_input_tokens: 5600 }, 'result-2'),
      NOW + 1000
    )

    expect(readDispatchTokenUsage(db, dispatchId)).toEqual({
      dispatch_id: dispatchId,
      input_tokens: 14,
      output_tokens: 290,
      cached_input_tokens: 10600,
      cache_write_input_tokens: 700,
      reports: 2,
      sources: ['claude-structured'],
      unreported_fields: [],
      updated_at: '2026-12-01T12:00:01Z',
      sessions: [
        {
          session_key: SESSION,
          source: 'claude-structured',
          input_tokens: 14,
          output_tokens: 290,
          cached_input_tokens: 10600,
          cache_write_input_tokens: 700,
          reports: 2,
          updated_at: '2026-12-01T12:00:01Z'
        }
      ]
    })
  })

  it('turns Codex running totals into per-Dispatch deltas, per thread', () => {
    const db = newDb()
    // Spend before the Dispatch belongs to no Dispatch, but sets the baseline.
    expect(recordAgentTokenUsage(db, codexTotal('thread-main', 1000, 100, 400), NOW)).toBeNull()
    const dispatchId = assignDispatch(db, SESSION)

    recordAgentTokenUsage(db, codexTotal('thread-main', 1500, 160, 900), NOW + 1000)
    recordAgentTokenUsage(db, codexTotal('thread-main', 1500, 160, 900), NOW + 2000)
    // A stale total below the last one adds nothing.
    recordAgentTokenUsage(db, codexTotal('thread-main', 1200, 120, 500), NOW + 3000)
    recordAgentTokenUsage(db, codexTotal('thread-main', 2100, 200, 1300), NOW + 4000)
    recordAgentTokenUsage(db, codexTotal('thread-helper', 300, 30, 100), NOW + 5000)

    const usage = readDispatchTokenUsage(db, dispatchId)
    expect(usage).toMatchObject({
      input_tokens: 1100 + 300,
      output_tokens: 100 + 30,
      cached_input_tokens: 900 + 100,
      cache_write_input_tokens: 0,
      reports: 3,
      sources: ['codex-structured'],
      unreported_fields: ['cache_write_input_tokens']
    })
    expect(usage?.sessions.map((session) => [session.session_key, session.reports])).toEqual([
      [`${SESSION}:thread-main`, 2],
      [`${SESSION}:thread-helper`, 1]
    ])
  })

  it('gives a just-settled Dispatch its final turn, and prefers the open Dispatch', () => {
    const db = newDb()
    const first = assignDispatch(db, SESSION, 'First')
    settle(db, first, NOW - 60_000)
    recordAgentTokenUsage(db, claudeTurn({ output_tokens: 50 }), NOW)
    expect(readDispatchTokenUsage(db, first)?.output_tokens).toBe(50)

    const second = assignDispatch(db, SESSION, 'Second')
    recordAgentTokenUsage(db, claudeTurn({ output_tokens: 70 }), NOW + 1000)
    expect(readDispatchTokenUsage(db, first)?.output_tokens).toBe(50)
    expect(readDispatchTokenUsage(db, second)?.output_tokens).toBe(70)

    settle(db, second, NOW)
    const late = NOW + SETTLED_DISPATCH_USAGE_GRACE_MS + 1000
    expect(recordAgentTokenUsage(db, claudeTurn({ output_tokens: 90 }), late)).toBeNull()
    expect(readDispatchTokenUsage(db, second)?.output_tokens).toBe(70)
  })

  it('keeps sessions apart and merges sources on one Dispatch', () => {
    const db = newDb()
    const mine = assignDispatch(db, SESSION)
    const theirs = assignDispatch(db, OTHER_SESSION)
    recordAgentTokenUsage(db, claudeTurn({ input_tokens: 9 }, null, OTHER_SESSION), NOW)
    recordAgentTokenUsage(db, claudeTurn({ input_tokens: 3, cache_write_input_tokens: 8 }), NOW)
    recordAgentTokenUsage(db, codexTotal('thread-main', 40, 4, 10), NOW)

    expect(readDispatchTokenUsage(db, theirs)?.input_tokens).toBe(9)
    expect(readDispatchTokenUsage(db, mine)).toMatchObject({
      input_tokens: 3 + 40,
      cached_input_tokens: 10,
      cache_write_input_tokens: 8,
      sources: ['claude-structured', 'codex-structured'],
      unreported_fields: ['cache_write_input_tokens']
    })
  })

  it('records nothing without a Dispatch, skips empty reports, and drops rows with the Dispatch', () => {
    const db = newDb()
    expect(recordAgentTokenUsage(db, claudeTurn({ output_tokens: 5 }), NOW)).toBeNull()
    const dispatchId = assignDispatch(db, SESSION)
    expect(readDispatchTokenUsage(db, dispatchId)).toBeNull()
    recordAgentTokenUsage(db, claudeTurn({}), NOW)
    expect(readDispatchTokenUsage(db, dispatchId)).toBeNull()

    recordAgentTokenUsage(db, claudeTurn({ output_tokens: -4, input_tokens: Number.NaN }), NOW)
    recordAgentTokenUsage(db, claudeTurn({ output_tokens: 5.7 }), NOW)
    expect(readDispatchTokenUsage(db, dispatchId)).toMatchObject({ output_tokens: 5, reports: 1 })

    db.db.prepare('PRAGMA foreign_keys = OFF').run()
    db.db.prepare('DELETE FROM dispatch_contexts WHERE id = ?').run(dispatchId)
    expect(db.db.prepare('SELECT COUNT(*) AS count FROM dispatch_token_usage').get()).toEqual({
      count: 0
    })
  })
})
