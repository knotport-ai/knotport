import { it, expect, vi, beforeEach } from 'vitest'
import { OrchestrationDb } from '../../runtime/orchestration/db/orchestration-db'
import { readWorkerOccupancy } from '../../runtime/orchestration/db/worker-occupancy'
import { workerAgentPool } from '../../runtime/orchestration/workers/agent-slots/worker-agent-slots-runtime'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { failOverChatWorker } from '../../runtime/orchestration/workers/turn-stops/chat-worker-provider-failover'
import { installWorkerProviderFailover } from './worker-provider-failover-registry'
import type { MoveSessionResult } from './session-failover-actions'

const mocks = vi.hoisted(() => ({
  provider: 'claude',
  moveSession: vi.fn<() => Promise<MoveSessionResult>>(),
  continueSession: vi.fn(async () => {})
}))
vi.mock('./session-failover-actions', () => ({
  ...mocks,
  writeFailoverNote: async () => {},
  moveRefusedNotice: () => 'Move refused'
}))
vi.mock('../../bots/bot-provider-failover', () => ({ readReadyBotAgents: async () => ['codex'] }))
vi.mock('./failover-agent-choice', () => ({ chooseFailoverAgent: () => 'codex' }))
vi.mock('../../native-chat/agent-session-wire/host/structured-agent-session-registry', () => ({
  getStructuredAgentSessionHost: () => ({
    deps: { store: { getRecord: () => ({ provider: mocks.provider }) } },
    conversation: async () => null
  })
}))
beforeEach(() => {
  vi.clearAllMocks()
  mocks.provider = 'claude'
})
it.each(['occupied', 'success', 'refusal', 'cancel', 'stop', 'committed-stop'])(
  'moves a running worker only within destination capacity on %s',
  async (mode) => {
    const db = new OrchestrationDb(':memory:')
    const settings = {
      maxConcurrentWorkers: 2,
      maxConcurrentWorkersPerAgent: 1,
      autoSwitchProviderOnLimit: true
    }
    const runtime = {
      getOrchestrationDb: () => db,
      requireStore: () => ({ getSettings: () => settings })
    } as unknown as KnotportRuntimeService
    installWorkerProviderFailover(runtime)
    try {
      const run = db.createRun({
        objective: 'Failover',
        coordinatorHandle: 'term_coord',
        coordinatorPaneKey: null
      })
      function ready(agent: string) {
        const { dispatch } = db.createStartingWorkerDispatch({
          taskRunId: run.id,
          taskSpec: 'Check',
          creator: { kind: 'system' },
          maxDepth: 5,
          startOptions: { agent }
        })
        db.db
          .prepare("UPDATE worker_dispatches SET state='ready' WHERE dispatch_id=?")
          .run(dispatch.id)
        return dispatch
      }
      const dispatch = ready('claude')
      if (mode === 'occupied') {
        ready('codex')
      }
      const { slots } = workerAgentPool(runtime)
      const observed: string[] = []
      mocks.moveSession.mockImplementation(async () => {
        observed.push(...readWorkerOccupancy(db, []).map((row) => row.agent))
        if (mode === 'cancel') {
          throw new Error('Cancelled')
        }
        if (mode === 'success' || mode === 'committed-stop') {
          mocks.provider = 'codex'
        }
        if (mode === 'stop' || mode === 'committed-stop') {
          db.beginWorkerStop(dispatch.id, 'runtime')
        }
        return mode === 'refusal'
          ? { moved: false, staged: false, refusal: 'Not ready' }
          : { moved: true }
      })
      const outcome = await failOverChatWorker(
        db,
        [{ dispatch }],
        {
          id: dispatch.id,
          agent: 'claude',
          sessionId: dispatch.id,
          kind: 'turn',
          outcome: 'failure',
          read: async () => null
        },
        { text: 'Quota exceeded', kind: 'usageLimitReached' }
      )
      expect(observed).toEqual(mode === 'occupied' ? [] : ['codex'])
      expect(mocks.continueSession).toHaveBeenCalledTimes(mode === 'success' ? 1 : 0)
      expect(outcome).toEqual(mode === 'success' ? { from: 'claude', to: 'codex' } : null)
      await slots.refresh()
      const charged = mode === 'success' || mode === 'committed-stop'
      expect(slots.running('codex')).toBe(charged || mode === 'occupied' ? 1 : 0)
      expect(slots.running('claude')).toBe(charged ? 0 : 1)
      expect(readWorkerOccupancy(db, []).find((row) => row.id === dispatch.id)?.agent).toBe(
        charged ? 'codex' : 'claude'
      )
    } finally {
      db.close()
    }
  }
)
