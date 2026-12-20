import { afterEach, describe, expect, it } from 'vitest'
import type {
  FrictionListResult,
  FrictionReportResult
} from '../../../../../shared/harness/friction-report'
import type { SessionCapabilityTokenPayload } from '../../../../security/session-capability-token'
import { peerCoordinatorCaller } from '../../../orchestration/addressing/orchestration-caller-identity'
import { KnotportRuntimeService } from '../../../knotport-runtime'
import { OrchestrationDb } from '../../../orchestration/db/orchestration-db'
import type { RpcContext } from '../../core'
import { FRICTION_METHODS } from './friction-methods'

const openDbs: OrchestrationDb[] = []

afterEach(() => {
  for (const db of openDbs.splice(0)) {
    db.close()
  }
})

const [reportMethod, listMethod] = FRICTION_METHODS

function setupRuntime(): { db: OrchestrationDb; runtime: KnotportRuntimeService; ctx: RpcContext } {
  const db = new OrchestrationDb(':memory:')
  openDbs.push(db)
  const runtime = new KnotportRuntimeService(null)
  runtime.setOrchestrationDb(db)
  return {
    db,
    runtime,
    ctx: { runtime, caller: { kind: 'local-cli' }, callerScope: { kind: 'owner' } }
  }
}

function callReport(params: Record<string, unknown>, ctx: RpcContext): FrictionReportResult {
  if (reportMethod.name !== 'friction.report') {
    throw new Error('Expected friction.report method')
  }
  const parsed = reportMethod.params.parse(params)
  return reportMethod.handler(parsed, ctx)
}

function callList(params: Record<string, unknown>, ctx: RpcContext): FrictionListResult {
  if (listMethod.name !== 'friction.list') {
    throw new Error('Expected friction.list method')
  }
  const parsed = listMethod.params.parse(params)
  return listMethod.handler(parsed, ctx)
}

function makePrincipal(
  overrides: Partial<SessionCapabilityTokenPayload> = {}
): SessionCapabilityTokenPayload {
  return {
    principalKind: 'worker',
    botId: 'bot_1',
    sessionId: 'sess_1',
    actsFor: 'owner',
    tainted: false,
    issuedAt: 1,
    expiresAt: 9_999_999_999,
    tokenId: 'tok_1',
    gen: 1,
    ...overrides
  }
}

describe('friction RPC methods', () => {
  it('round-trips friction.report and friction.list with filtering and paging', () => {
    const { ctx } = setupRuntime()

    const first = callReport(
      {
        kind: 'truncated-output',
        where: 'knotport terminal read',
        note: 'First error line truncated',
        taskId: 'task_a',
        dispatchId: 'ctx_missing_is_ok'
      },
      ctx
    )

    expect(first.report).toMatchObject({
      kind: 'truncated-output',
      where_ref: 'knotport terminal read',
      note: 'First error line truncated',
      task_id: 'task_a',
      dispatch_id: 'ctx_missing_is_ok',
      agent: null,
      harness_profile: null
    })

    callReport(
      {
        kind: 'unnecessary-step',
        where: 'src/cli/index.ts',
        note: 'Required redundant check'
      },
      ctx
    )

    const filtered = callList({ kind: 'truncated-output', since: '1h', limit: 10 }, ctx)
    expect(filtered.count).toBe(1)
    expect(filtered.hasMore).toBe(false)
    expect(filtered.nextCursor).toBeNull()
    expect(filtered.reports[0]?.id).toBe(first.report.id)

    const page1 = callList({ limit: 1 }, ctx)
    expect(page1.hasMore).toBe(true)
    expect(page1.nextCursor).not.toBeNull()

    const page2 = callList({ limit: 1, cursor: page1.nextCursor! }, ctx)
    expect(page2.reports).toHaveLength(1)
    expect(page2.hasMore).toBe(false)
  })

  it('enriches optional metadata from a known dispatch without failing on unknown or invalid optional metadata', () => {
    const { db, ctx } = setupRuntime()
    const { task, dispatch } = db.createStartingWorkerDispatch({
      creator: { kind: 'system' },
      maxDepth: 5,
      startOptions: { agent: 'codex' },
      taskSpec: 'Friction enrichment test',
      taskRunId: 'run_legacy_local',
      harnessProfile: 'frontier-native'
    })

    const enriched = callReport(
      {
        kind: 'missing-signal',
        where: 'knotport orchestration check',
        note: 'No hint for empty inbox',
        dispatchId: dispatch.id
      },
      ctx
    )

    expect(enriched.report).toMatchObject({
      task_id: task.id,
      dispatch_id: dispatch.id,
      agent: 'codex',
      harness_profile: 'frontier-native'
    })

    // Non-blocking behavior: invalid optional harnessProfile and non-string optional fields never fail.
    const resilient = callReport(
      {
        kind: 'other',
        where: 'knotport status',
        note: 'Minor wording snag',
        taskId: '',
        dispatchId: null,
        agent: 123,
        harnessProfile: 'not-a-profile'
      },
      ctx
    )

    expect(resilient.report).toMatchObject({
      kind: 'other',
      task_id: null,
      dispatch_id: null,
      agent: null,
      harness_profile: null
    })
  })

  it('accepts any kind label and a missing where, but rejects a blank note and malformed --since or --cursor', () => {
    const { ctx } = setupRuntime()

    expect(reportMethod.params.safeParse({ kind: 'made-up-kind', note: 'note' }).success).toBe(true)
    expect(reportMethod.params.safeParse({ where: '   ', note: 'note' }).success).toBe(true)
    expect(
      reportMethod.params.safeParse({
        kind: 'other',
        where: 'cmd',
        note: ''
      }).success
    ).toBe(false)
    expect(listMethod.params.safeParse({ kind: 'any-label' }).success).toBe(true)
    expect(listMethod.params.safeParse({ limit: 0 }).success).toBe(false)
    expect(listMethod.params.safeParse({ limit: 501 }).success).toBe(false)

    expect(() => callList({ since: 'yesterday' }, ctx)).toThrow(/Invalid --since/)
    expect(() => callList({ cursor: 'not-a-cursor' }, ctx)).toThrow(/Invalid --cursor/)
  })

  it('records open kinds from new and older CLIs and lists kindRaw and severity', () => {
    const { ctx } = setupRuntime()

    // A newer CLI sends the canonical kind plus the raw label; an older one only a canonical kind.
    const newer = callReport(
      { kind: 'other', kindRaw: 'wrong-state', severity: 'blocked', note: 'Stale item status' },
      ctx
    )
    const older = callReport({ kind: 'tool-overlap', where: 'knotport ps', note: 'Overlap' }, ctx)
    const rawOnly = callReport({ kind: 'Truncated_Output', severity: 'high', note: 'Cut' }, ctx)

    expect(newer.report).toMatchObject({
      kind: 'other',
      kindRaw: 'wrong-state',
      severity: 'blocked',
      where_ref: ''
    })
    expect(older.report).toMatchObject({ kind: 'tool-overlap', kindRaw: null, severity: null })
    expect(rawOnly.report).toMatchObject({
      kind: 'truncated-output',
      kindRaw: 'Truncated_Output',
      severity: 'blocked'
    })

    const listed = callList({}, ctx)
    expect(listed.reports.map((report) => [report.kind, report.kindRaw, report.severity])).toEqual(
      expect.arrayContaining([
        ['other', 'wrong-state', 'blocked'],
        ['tool-overlap', null, null],
        ['truncated-output', 'Truncated_Output', 'blocked']
      ])
    )
    expect(callList({ kind: 'WRONG-STATE' }, ctx).reports.map((report) => report.id)).toEqual([
      newer.report.id
    ])
    expect(callList({ kind: 'truncated output' }, ctx).reports.map((report) => report.id)).toEqual([
      rawOnly.report.id
    ])
  })

  it('enforces local-only owner scoping and rejects remote, teammate, mobile, plugin, and tainted callers', () => {
    const { runtime } = setupRuntime()

    const allowedContexts: RpcContext[] = [
      { runtime, caller: { kind: 'local-cli' }, callerScope: { kind: 'owner' } },
      { runtime, caller: { kind: 'desktop' }, callerScope: { kind: 'owner' } },
      {
        runtime,
        caller: {
          kind: 'agent-session',
          principalKind: 'worker',
          botId: 'bot_1',
          sessionId: 'sess_1',
          actsFor: 'owner',
          tainted: false
        },
        agentBrokerChannel: true,
        agentPrincipal: makePrincipal()
      }
    ]

    for (const allowedCtx of allowedContexts) {
      expect(
        callReport({ kind: 'other', where: 'local-check', note: 'allowed' }, allowedCtx)
      ).toMatchObject({ report: { kind: 'other' } })
      expect(callList({ limit: 5 }, allowedCtx)).toMatchObject({
        reports: expect.any(Array)
      })
    }

    const deniedContexts: RpcContext[] = [
      {
        runtime,
        callerScope: { kind: 'bot-share', botId: 'bot_1', accountId: 'acct_1', workspaceTier: true }
      },
      { runtime, callerScope: { kind: 'mobile' } },
      { runtime, callerScope: { kind: 'runtime-paired', grants: [] } },
      { runtime, caller: { kind: 'paired-device', deviceId: 'dev_remote' } },
      { runtime, pairedDeviceId: 'dev_remote' },
      {
        runtime,
        orchestrationCaller: peerCoordinatorCaller({
          run_id: 'run_peer',
          conversation_id: 'conv_peer',
          peer_fingerprint: 'fp_1',
          home_run_id: 'run_home',
          home_label: 'Remote Mac',
          state: 'open',
          created_at: '2026-12-18T00:00:00Z'
        })
      },
      { runtime, plugin: { key: 'ext', name: 'Ext' } },
      { runtime, agentBrokerChannel: true },
      {
        runtime,
        agentBrokerChannel: true,
        agentPrincipal: makePrincipal({ principalKind: 'bot', actsFor: 'non_owner' })
      },
      {
        runtime,
        agentBrokerChannel: true,
        agentPrincipal: makePrincipal({ principalKind: 'bot', tainted: true })
      }
    ]

    for (const deniedCtx of deniedContexts) {
      expect(() =>
        callReport({ kind: 'other', where: 'remote-check', note: 'should deny' }, deniedCtx)
      ).toThrow(/local-only|plugins|session/)
      expect(() => callList({}, deniedCtx)).toThrow(/local-only|plugins|session/)
    }
  })
})
