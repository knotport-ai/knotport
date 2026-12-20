import { expect } from 'vitest'
import {
  agentJournalItemKey,
  agentJournalSubmissionKey
} from '../../../../../shared/agent-session/journal/agent-session-journal-item-key'
import {
  HOST_TEST_NOW,
  HOST_TEST_THREAD as threadId,
  HOST_TEST_SESSION as sessionId
} from './structured-agent-session-host-test-data.test-fixture'
import type { QueuedMessageTestRig } from './structured-agent-session-queued-message-rig.test-fixture'

export async function openOwnerTurn(rig: QueuedMessageTestRig, ownerBotId?: string) {
  const id = await rig.workingSend({ ownerBotId })
  await rig.settleAccepted(id, 'first')
  const identity = { provider: 'codex', threadId, turnId: `turn-of-${id}`, ordinal: 0 } as const
  const turn = (state: 'running' | 'completed') =>
    rig.journal().appendItem(
      identity,
      {
        kind: 'turn',
        turnId: identity.turnId,
        userItemId: agentJournalSubmissionKey(id),
        state,
        startedAt: HOST_TEST_NOW,
        ...(state === 'completed'
          ? { completedAt: HOST_TEST_NOW + 1, outcome: 'success' as const }
          : {})
      },
      { fence: 1, turnScope: { kind: 'thread' } }
    )
  await turn('running')
  const work = await rig.host.currentWork(sessionId)
  expect(work?.activeTurnId()).toBe(identity.turnId)
  const binding = {
    ownerBotId: 'helper',
    botTurnEpoch: work!.cursor.epoch,
    steerIntoTurnItemId: agentJournalItemKey(identity)
  }
  return { turn, binding }
}
