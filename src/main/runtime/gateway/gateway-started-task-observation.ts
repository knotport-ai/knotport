import { structuredAgentSessionSendTurn } from '../../../shared/structured-agent-session-send-turn'
import { readAgentJournalTurnOutcome } from '../../../shared/agent-session/lifecycle/records/agent-session-turn-record'
import { observeStructuredSend } from '../../native-chat/agent-session-wire/delivery/structured-agent-session-send-observation'
import type { StructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-host'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { GatewayStartedTask } from './gateway-command-ledger'
import type { GatewayShadowWorkerClient } from './gateway-shadow-worker-client'

export async function repairGatewayStartedTasks(
  worker: GatewayShadowWorkerClient,
  stopped: () => boolean
): Promise<void> {
  const host = getStructuredAgentSessionHost()
  if (!host) {
    return
  }
  for (const entry of await worker.call('runningTasks')) {
    if (stopped()) {
      return
    }
    const outcome = await observeGatewayStartedTask(host, entry).catch(() => undefined)
    if (outcome && !stopped()) {
      await worker.call('settleTask', entry.sessionId, outcome.status, outcome.at)
    }
  }
}

export async function observeGatewayStartedTask(
  host: Pick<StructuredAgentSessionHost, 'journalReads' | 'currentWork'>,
  task: GatewayStartedTask
): Promise<{ status: 'completed' | 'failed' | 'cancelled'; at: number } | undefined> {
  const observed = await observeStructuredSend(host, task, { withoutToolOutput: true })
  const placed = structuredAgentSessionSendTurn(observed.journal, task)
  if (placed.kind === 'refused' || placed.kind === 'none') {
    const submission = observed.journal.submissions.findLast(
      (entry) =>
        entry.clientMessageId === task.clientMessageId ||
        entry.queuedMessageId === task.clientMessageId
    )
    return {
      status: placed.kind === 'refused' ? 'failed' : 'cancelled',
      at: submission?.resolvedAt ?? submission?.submittedAt ?? task.task.createdAt
    }
  }
  const tracked =
    placed.kind === 'turn' ? placed : placed.kind === 'shared' ? placed.turn : undefined
  if (!tracked || tracked.turn.state === 'running' || (await observed.asking(tracked.itemId))) {
    return undefined
  }
  const outcome = readAgentJournalTurnOutcome(tracked.turn)
  if (!outcome) {
    return undefined
  }
  // Use the same edge as the saved chat summary, including a recovered turn.
  const item = observed.journal.items.find((entry) => entry.itemId === tracked.itemId)
  return {
    status: outcome === 'success' ? 'completed' : outcome === 'failure' ? 'failed' : 'cancelled',
    at: item?.recoveredAt ?? tracked.turn.completedAt ?? item?.observedAt ?? task.task.createdAt
  }
}
