import type { AgentSessionQueuedMessageWaitReason } from '../../../../shared/agent-session/requests/agent-session-queued-message-wire'
import { structuredAgentSessionCommandRunning } from '../operations/structured-agent-session-command-turn'
import { botTurnCommand } from '../../../../shared/bots/bot-turn-intent'
import type { StructuredAgentSessionProviderChild } from '../host/structured-agent-session-host-types'
import type { StructuredAgentSessionAdapter } from '../providers/structured-agent-session-adapter'
import { structuredAgentSessionChildAcceptsInput } from './structured-agent-session-child-input'
import { codexTurnOptionsDiffer } from '../options/structured-agent-session-message-options'
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import { queuedCardTurnOptions } from '../../../../shared/agent-session/lifecycle/provider-switch/agent-session-provider-switch'
import type { QueuedMessageRow } from '../../agent-session-journal/queued-messages/queued-message-table'
import type { StructuredAgentSessionObservedWork } from '../observations/structured-agent-session-observed-work'
import {
  permissionWithinQueuedCeiling,
  queuedPermissionCeiling
} from '../options/structured-agent-session-queued-permission'

export type StructuredQueueSteeringInput = {
  record: AgentSessionRecord | null
  work: Pick<StructuredAgentSessionObservedWork, 'activeTurnId' | 'activeTurn'> | null
  child: StructuredAgentSessionProviderChild | null | undefined
  stopping: boolean
  adapter: StructuredAgentSessionAdapter
}

export function canSteerStructuredQueuedMessage(
  input: StructuredQueueSteeringInput,
  card: QueuedMessageRow
): boolean {
  return structuredQueuedMessageSteerBlock(input, card) === null
}

/** What already holds every message of the chat, whether or not its agent is running yet. */
export function structuredQueueKnownHold({
  record,
  work,
  child,
  stopping
}: Omit<StructuredQueueSteeringInput, 'adapter'>): 'switching' | 'stopping' | 'command' | null {
  if (record?.pendingProviderSwitch) {
    return 'switching'
  }
  if (child?.close || stopping) {
    return 'stopping'
  }
  return work && structuredAgentSessionCommandRunning(work) ? 'command' : null
}

/** What keeps the live child from taking this card in now; null when it can. */
export function structuredQueuedMessageSteerBlock(
  input: StructuredQueueSteeringInput,
  card: QueuedMessageRow
): AgentSessionQueuedMessageWaitReason | null {
  const { record, work, child, adapter } = input
  // First, so an agent that has yet to start is never what a held message seems to wait for.
  const hold = structuredQueueKnownHold(input)
  if (hold) {
    return hold
  }
  if (!record || !work || !child) {
    return 'starting'
  }
  const running = adapter.runningPermissionMode?.(record.sessionId) ?? child.permissionMode
  if (card.botIdleOnly || card.ownerBotId || card.steerIntoTurnItemId) {
    if (
      !card.ownerBotId ||
      !card.steerIntoTurnItemId ||
      card.deliveryMode !== 'steer' ||
      botTurnCommand(card.body) ||
      card.targetSelection ||
      work.activeTurn()?.item.itemId !== card.steerIntoTurnItemId ||
      adapter.steeringMode?.(record.sessionId) !== 'inject'
    ) {
      return 'turn'
    }
    if (record.permissionMode && record.permissionMode !== running) {
      return 'permission'
    }
  }
  const limit = queuedPermissionCeiling(
    card.body.queuedPermissionCeiling,
    card.targetSelection?.permissionMode
  )
  if (
    limit &&
    (!running || permissionWithinQueuedCeiling(record.provider, running, limit) !== running)
  ) {
    return 'permission'
  }
  if (!structuredAgentSessionChildAcceptsInput({ ...input, current: true })) {
    return 'starting'
  }
  return codexTurnOptionsDiffer(
    record,
    queuedCardTurnOptions(card, undefined, record),
    child,
    adapter
  )
    ? 'options'
    : null
}
