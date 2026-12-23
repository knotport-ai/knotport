import type {
  AgentJournalItemBody,
  AgentJournalRenderItem
} from '../../../../shared/agent-session/journal/agent-session-journal-types'
import type { AgentJournalTurnScope } from '../../../../shared/agent-session/journal/agent-session-journal-turn-scope'
import { parseAgentJournalItemKey } from '../../../../shared/agent-session/journal/agent-session-journal-item-key'
import {
  agentJournalLinkageFields,
  isRootAgentJournalItem,
  namesAgentJournalProducer
} from '../../../../shared/agent-session/journal/agent-session-journal-producer'
import { readAgentJournalTurn } from '../../../../shared/agent-session/lifecycle/records/agent-session-turn-record'
import { isUnverifiedEndAgentJournalToolCall } from '../../../../shared/agent-session/journal/agent-journal-tool-call-lifecycle'
import {
  isRunningStructuredAgentSessionToolAction,
  isStructuredAgentSessionToolAction
} from '../../../../shared/agent-session/view/messages/structured-agent-session-tool-call-block'
import type { JournalReducerState } from './journal-reducer'
import { getJournalInputOrder } from '../input-order/journal-input-order-registry'

export function statedOrDerivedTurnScope(
  state: JournalReducerState,
  write: { body: AgentJournalItemBody; turnScope?: AgentJournalTurnScope }
): AgentJournalTurnScope {
  return write.turnScope ?? state.derivedTurnScope.scopeFor(write.body)
}

export function upsertJournalItem(
  state: JournalReducerState,
  itemId: string,
  revision: number,
  next: AgentJournalRenderItem,
  /** Creation fixes ownerFence; revisions retain it, while explicit executionOwner may change. */
  fences: { fence: number; ownerFence?: number; executionOwner?: number }
): void {
  const tombstoned = state.tombstones.get(itemId)
  if (tombstoned !== undefined && revision <= tombstoned) {
    return
  }
  const existing = state.items.get(itemId)
  if (existing && revision <= existing.revision) {
    return
  }
  state.derivedTurnScope.observe(itemId, isRootAgentJournalItem(next), existing?.body, next.body)
  if (fences.executionOwner !== undefined) {
    state.itemExecutionOwners.set(itemId, fences.executionOwner)
  }
  if (!existing) {
    state.items.set(itemId, next)
    state.itemFences.set(itemId, fences.ownerFence ?? fences.fence)
    state.tombstones.delete(itemId)
  } else {
    state.items.set(itemId, journalItemRevisionValue(existing, next))
    state.tombstones.delete(itemId)
  }
  getJournalInputOrder(state)?.noteItem(state, itemId)
}

/** A running call's settling revision is where the host sees its end, so every writer stamps it here.
 *  Crash recovery and an unproven end only close the row: neither says when the call ended. */
function withObservedToolEnd(
  existing: AgentJournalRenderItem,
  next: AgentJournalRenderItem
): AgentJournalItemBody {
  const { body } = next
  if (
    !isStructuredAgentSessionToolAction(existing.body) ||
    !isStructuredAgentSessionToolAction(body) ||
    isRunningStructuredAgentSessionToolAction(body) ||
    body.completedAt !== undefined
  ) {
    return body
  }
  // A writer that restates the call's start as its revision's time has not said when it ended.
  const unproven =
    next.recovered === true ||
    next.observedAt <= existing.observedAt ||
    (body.kind === 'tool-call' && isUnverifiedEndAgentJournalToolCall(body))
  const completedAt = isRunningStructuredAgentSessionToolAction(existing.body)
    ? unproven
      ? undefined
      : next.observedAt
    : existing.body.completedAt
  return completedAt === undefined ? body : { ...body, completedAt }
}

/** Revisions preserve the current placement, including a handover or rejection's later move. */
export function journalItemRevisionValue(
  existing: AgentJournalRenderItem,
  next: AgentJournalRenderItem
): AgentJournalRenderItem {
  const submitted =
    existing.body.kind === 'message' &&
    existing.body.role === 'user' &&
    parseAgentJournalItemKey(existing.itemId)?.provider === 'knotport'
  const { sequenceIndex: _revisedAt, ...revised } = next
  return {
    ...revised,
    ...(namesAgentJournalProducer(next) ? {} : agentJournalLinkageFields(existing)),
    body: submitted ? existing.body : withObservedToolEnd(existing, next),
    sequence: existing.sequence,
    ...(existing.sequenceIndex !== undefined ? { sequenceIndex: existing.sequenceIndex } : {}),
    observedAt: existing.observedAt,
    turnScope: existing.turnScope ?? next.turnScope
  }
}

export function removeJournalItem(
  state: JournalReducerState,
  itemId: string,
  revision: number
): void {
  const existing = state.items.get(itemId)
  if (existing && revision <= existing.revision) {
    return
  }
  const tombstoned = state.tombstones.get(itemId)
  if (tombstoned !== undefined && revision <= tombstoned) {
    return
  }
  if (existing) {
    state.derivedTurnScope.observe(
      itemId,
      isRootAgentJournalItem(existing),
      existing.body,
      undefined
    )
    const turnId = readAgentJournalTurn(existing.body)?.turnId
    if (turnId !== undefined) {
      state.removedTurnIds.add(turnId)
    }
  }
  state.tombstones.set(itemId, revision)
  state.items.delete(itemId)
  state.itemFences.delete(itemId)
  state.itemExecutionOwners.delete(itemId)
  getJournalInputOrder(state)?.noteItem(state, itemId)
}
