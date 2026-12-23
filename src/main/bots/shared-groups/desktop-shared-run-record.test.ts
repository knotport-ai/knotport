import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { OrchestrationDb } from '../../runtime/orchestration/db/orchestration-db'
import { AgentRunCanceledPayloadWire } from '../../../shared/conversations/agent-run-wire'
import { DesktopSharedRunRecord } from './desktop-shared-run-record'
import {
  BOT_ID,
  DM_CONV_ID,
  makeClaimedRun,
  makeFakeChat,
  OWNER_ID,
  RUN_ID
} from './desktop-shared-group-bot-runner.test-fixture'

let db: OrchestrationDb
beforeEach(() => {
  db = new OrchestrationDb(':memory:')
})
afterEach(() => db.close())

function fixture(ledger: () => OrchestrationDb | null = () => db, isCurrent = () => true) {
  const { chat, agentRuns } = makeFakeChat()
  const onError = vi.fn()
  return {
    record: new DesktopSharedRunRecord({ chat, ledger, isCurrent, onError }),
    agentRuns,
    onError
  }
}

it('tells the chat and the lasting record the same thing from claim to end', () => {
  const { record, agentRuns } = fixture()
  const claimed = makeClaimedRun()
  record.claimed(claimed)
  record.renewed({ runId: RUN_ID, state: 'working' }, { ...claimed, state: 'working' })
  expect(db.getSharedBotRun(RUN_ID)?.phase).toBe('running')
  expect(agentRuns.isActive(DM_CONV_ID, RUN_ID)).toBe(true)

  record.replyPublishFailed(claimed)
  // A heartbeat answered before the end and read after it revives the run in neither.
  record.renewed({ runId: RUN_ID, state: 'working' }, { ...claimed, state: 'working' })
  expect(db.getSharedBotRun(RUN_ID)?.phase).toBe('failed')
  expect(agentRuns.isActive(DM_CONV_ID, RUN_ID)).toBe(false)
})

it('waits again for a claim after its lease lapsed, and ends when the server says so', () => {
  const { record } = fixture()
  record.claimed(makeClaimedRun())
  record.endedElsewhere(RUN_ID, { leaseLost: true })
  expect(db.getSharedBotRun(RUN_ID)?.phase).toBe('awaiting_host')
  record.claimed(makeClaimedRun({ lease_attempts: 2 }))
  record.endedElsewhere(RUN_ID, { leaseLost: false, failureCode: 'max_run_age_exceeded' })
  expect(db.getSharedBotRun(RUN_ID)).toMatchObject({
    phase: 'failed',
    failureCode: 'max_run_age_exceeded'
  })
})

it('keeps why the server canceled a run, however it was heard, until the run is claimed again', () => {
  const { record } = fixture()
  record.claimed(makeClaimedRun({ version: 2 }))
  // A refused heartbeat says only that it was canceled; the event that follows says why.
  record.endedElsewhere(RUN_ID, {})
  expect(db.getSharedBotRun(RUN_ID)).toMatchObject({ phase: 'canceled', cancelCode: null })
  record.heard({
    kind: 'agent_run.canceled',
    canceled: AgentRunCanceledPayloadWire.parse({
      run_id: RUN_ID,
      version: 3,
      conversation_id: DM_CONV_ID,
      bot_id: BOT_ID,
      owner_account_id: OWNER_ID,
      cancel_code: 'access_revoked'
    })
  })
  record.endedElsewhere(RUN_ID, {})
  expect(db.getSharedBotRun(RUN_ID)).toMatchObject({
    phase: 'canceled',
    cancelCode: 'access_revoked',
    version: 3
  })
  record.claimed(makeClaimedRun({ version: 4 }))
  expect(db.getSharedBotRun(RUN_ID)).toMatchObject({ phase: 'starting', cancelCode: null })
})

it('goes on when the record cannot be written, and writes nothing for a signed-out person', () => {
  const broken = fixture(() => {
    throw new Error('disk full')
  })
  broken.record.claimed(makeClaimedRun())
  expect(broken.agentRuns.isActive(DM_CONV_ID, RUN_ID)).toBe(true)
  expect(broken.onError).toHaveBeenCalled()

  fixture(
    () => db,
    () => false
  ).record.claimed(makeClaimedRun())
  expect(db.getSharedBotRun(RUN_ID)).toBeNull()
})
