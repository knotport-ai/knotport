import { tmpdir } from 'node:os'
import { z } from 'zod'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RpcContext } from '../../rpc/core'
import { createOrchestrationRpcHarness } from '../../rpc/methods/orchestration/rpc-test-harness'
import {
  callerMayReadHostMeter,
  readDispatchMeterLine,
  readHostMeterReadings,
  readRunMeterLine,
  resetHostMeterCache,
  settleHostMeterSample
} from './host-meter'

// No native sampler: the host sample is the fallback reading, as on a headless server.
vi.mock('../../../native-backend/resource-telemetry-socket', () => ({
  openResourceSocket: async () => null,
  resourceReadings: async function* () {}
}))
vi.mock('../../../persistence/loading-store/user-data-path', () => ({
  getCanonicalUserDataPath: () => tmpdir()
}))

const BriefAnswer = z.object({ preamble: z.string() })
const CheckAnswer = z.object({ meter: z.string().optional() })

const LINE =
  /^\[Knotport meter\] elapsed (\?|\d{2,}:\d{2}(?::\d{2})?)(?: of \d{2,}:\d{2}(?::\d{2})?| · no time limit)? · turn (\?|\d+) · context .+ · quota .+ · host .+ · slots (\?|\d+)\/(\?|\d+) \(run (\?|\d+)\/(\?|\d+)\)$/

const LOCAL_CLI: RpcContext['caller'] = { kind: 'local-cli' }
const DESKTOP: RpcContext['caller'] = { kind: 'desktop' }
const PHONE: RpcContext['caller'] = { kind: 'paired-device', deviceId: 'phone' }

const harness = createOrchestrationRpcHarness()
beforeEach(() => resetHostMeterCache())
afterEach(() => {
  harness.cleanup()
  vi.restoreAllMocks()
})

describe('callerMayReadHostMeter', () => {
  it("gives the meter to this computer's owner only", () => {
    for (const caller of [DESKTOP, LOCAL_CLI]) {
      expect(callerMayReadHostMeter({ caller })).toBe(true)
    }
    const refused: Pick<RpcContext, 'caller' | 'callerScope'>[] = [
      {},
      { caller: PHONE },
      { caller: LOCAL_CLI, callerScope: { kind: 'runtime-paired', grants: [] } }
    ]
    for (const ctx of refused) {
      expect(callerMayReadHostMeter(ctx)).toBe(false)
    }
  })

  it('refuses an agent session acting for a non-owner or tainted, as friction reports do', () => {
    const principal = (
      actsFor: 'owner' | 'non_owner',
      tainted: boolean
    ): RpcContext['agentPrincipal'] => ({
      principalKind: 'bot',
      botId: 'bot-1',
      sessionId: 'session-1',
      actsFor,
      tainted,
      issuedAt: 0,
      expiresAt: 1,
      tokenId: 'token-1',
      gen: 1
    })
    const session = (actsFor: 'owner' | 'non_owner', tainted: boolean): RpcContext['caller'] => ({
      kind: 'agent-session',
      principalKind: 'bot',
      botId: 'bot-1',
      sessionId: 'session-1',
      actsFor,
      tainted
    })
    expect(callerMayReadHostMeter({ caller: session('owner', false) })).toBe(true)
    expect(callerMayReadHostMeter({ caller: session('non_owner', false) })).toBe(false)
    expect(callerMayReadHostMeter({ caller: session('owner', true) })).toBe(false)
    const caller = LOCAL_CLI
    expect(callerMayReadHostMeter({ caller, agentPrincipal: principal('owner', false) })).toBe(true)
    expect(callerMayReadHostMeter({ caller, agentPrincipal: principal('non_owner', false) })).toBe(
      false
    )
    expect(callerMayReadHostMeter({ caller, agentPrincipal: principal('owner', true) })).toBe(false)
  })
})

describe('readHostMeterReadings', () => {
  it('never waits on the sampler: a cold cache reads as unknown, then fills', async () => {
    const { runtime } = harness.setup()
    const cold = await readHostMeterReadings(runtime)
    expect(cold).toEqual({ providers: null, failoverFrom: null, host: null, slots: null })
    await settleHostMeterSample()
    const warm = await readHostMeterReadings(runtime)
    expect(warm.host?.policyMode).toBe('unknown')
    expect(warm.slots).toEqual(expect.objectContaining({ active: 0 }))
  })

  it('degrades instead of throwing', async () => {
    const closed = (): never => {
      throw new Error('closed')
    }
    const broken = { getOrchestrationDb: closed, requireStore: closed }
    await expect(readDispatchMeterLine(broken, 'ctx_missing')).resolves.toBe(
      '[Knotport meter] elapsed ? · turn ? · context ? · quota ? · host ? cpu ? mem ? · slots ?/? (run ?/?)'
    )
    await expect(readRunMeterLine(broken, 'run_missing', null)).resolves.toMatch(LINE)
  })
})

describe('the meter in briefs and checks', () => {
  function dispatched() {
    const state = harness.setup()
    const task = state.db.createTask({ spec: 'Meter spec' })
    const dispatch = state.db.createDispatchContext({
      taskId: task.id,
      assigneeHandle: 'term_worker',
      creator: { kind: 'terminal', handle: 'term_coord' },
      maxDepth: 4
    })
    return { ...state, task, dispatch }
  }

  it("states a Dispatch's elapsed time, its brief's turn and its Run's breadth", async () => {
    const { runtime, dispatch } = dispatched()
    const createdAt = Date.parse(`${dispatch.created_at.replace(' ', 'T')}Z`)
    const brief = await readDispatchMeterLine(runtime, dispatch.id, {
      briefing: true,
      now: createdAt + 42 * 60_000
    })
    expect(brief).toMatch(LINE)
    expect(brief).toContain('elapsed 42:00 · no time limit · turn 1 · context ? ·')
    expect(brief).toMatch(/\(run \d+\/8\)$/)
    // Outside a brief, a Dispatch without token reports has no known turn.
    expect(await readDispatchMeterLine(runtime, dispatch.id)).toContain(' · turn ? · ')
  })

  it('renders Dispatch time budget, real token usage budget and pacing', async () => {
    const { runtime, db, activeRunId } = harness.setup()
    const started = db.createStartingWorkerDispatch({
      creator: { kind: 'system' },
      maxDepth: 4,
      startOptions: {},
      taskSpec: 'Budgeted work',
      taskRunId: activeRunId,
      timeBudgetMs: 60_000,
      tokenBudget: 600_000,
      pacing: 'thorough'
    })
    db.db
      .prepare(
        `INSERT INTO dispatch_token_usage (
           dispatch_id, session_key, source, input_tokens, output_tokens,
           cached_input_tokens, cache_write_input_tokens, reports, updated_at
         ) VALUES (?, 's1', 'claude-structured', 200000, 12000, 0, 0, 2, datetime('now'))`
      )
      .run(started.dispatch.id)
    const createdAt = Date.parse(`${started.dispatch.created_at.replace(' ', 'T')}Z`)
    const line = await readDispatchMeterLine(runtime, started.dispatch.id, {
      briefing: true,
      now: createdAt + 12_000
    })
    expect(line.length).toBeLessThanOrEqual(200)
    expect(line).toContain('elapsed 00:12 of 01:00')
    expect(line).toContain('turn 3')
    expect(line).toContain('tokens 212k of 600k')
    expect(line).toContain('pacing thorough')
  })

  it("carries the meter in a local brief's preamble, and not a paired device's", async () => {
    const { runtime, dispatch } = dispatched()
    const brief = async (caller: RpcContext['caller']) =>
      BriefAnswer.parse(
        await harness.call('orchestration.brief', { dispatch: dispatch.id }, { runtime, caller })
      ).preamble
    expect(await brief(LOCAL_CLI)).toMatch(
      /\n\[Knotport meter\] elapsed \d{2,}:\d{2}(?::\d{2})? · no time limit · turn 1 · .+\n/
    )
    expect(await brief(PHONE)).not.toContain('[Knotport meter]')
  })

  it("ends a local owner's check with the meter, and omits it for anyone else", async () => {
    const { runtime, activeRunId } = harness.setup()
    const check = async (caller: RpcContext['caller']) =>
      CheckAnswer.parse(
        await harness.call(
          'orchestration.check',
          { terminal: 'term_coord', peek: true },
          { runtime, caller }
        )
      )
    const local = await check(LOCAL_CLI)
    expect(local.meter).toMatch(LINE)
    expect(local.meter).toMatch(/\(run 0\/8\)$/)
    expect(activeRunId).toBeDefined()
    expect((await check(PHONE)).meter).toBeUndefined()
  })
})
