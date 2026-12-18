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

export function canSteerStructuredQueuedMessage(
  input: {
    record: AgentSessionRecord | null
    work: Pick<StructuredAgentSessionObservedWork, 'activeTurnId' | 'activeTurn'> | null
    child: StructuredAgentSessionProviderChild | null | undefined
    stopping: boolean
    adapter: StructuredAgentSessionAdapter
  },
  card: QueuedMessageRow
): boolean {
  const running =
    input.record &&
    (input.adapter.runningPermissionMode?.(input.record.sessionId) ?? input.child?.permissionMode)
  if (
    (card.botIdleOnly || card.ownerBotId || card.steerIntoTurnItemId) &&
    (!card.ownerBotId ||
      !card.steerIntoTurnItemId ||
      card.deliveryMode !== 'steer' ||
      botTurnCommand(card.body) ||
      card.targetSelection ||
      !input.record ||
      input.work?.activeTurn()?.item.itemId !== card.steerIntoTurnItemId ||
      input.adapter.steeringMode?.(input.record.sessionId) !== 'inject' ||
      (input.record.permissionMode && input.record.permissionMode !== running))
  ) {
    return false
  }
  const effectiveOptions = queuedCardTurnOptions(card, undefined, input.record ?? undefined)
  const limit = queuedPermissionCeiling(
    card.body.queuedPermissionCeiling,
    card.targetSelection?.permissionMode
  )
  if (
    limit &&
    input.record &&
    (!running || permissionWithinQueuedCeiling(input.record.provider, running, limit) !== running)
  ) {
    return false
  }
  return Boolean(
    input.record &&
    !input.record.pendingProviderSwitch &&
    input.work &&
    input.child &&
    structuredAgentSessionChildAcceptsInput({ ...input, current: true }) &&
    !codexTurnOptionsDiffer(input.record, effectiveOptions, input.child, input.adapter)
  )
}
