import { botInputLimit, takeSettledBotInput } from './bot-input-isolation'
import type { AgentJournalSubmission } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import { sameProviderChild } from '../host/structured-agent-session-provider-child'
import { continuingStructuredAgentSessionInput } from './structured-agent-session-handing-over'
import { agentJournalSubmissionKey } from '../../../../shared/agent-session/journal/agent-session-journal-item-key'
import { readAgentJournalTurn } from '../../../../shared/agent-session/lifecycle/records/agent-session-turn-record'
import type { JournalWriterCommit } from '../../agent-session-journal/journal-writer-changes'
import type { StructuredAgentSessionDeliveryLoopDeps } from './structured-agent-session-delivery-loop-deps'
import type {
  StructuredAgentSessionHostDeps,
  StructuredAgentSessionHostSession,
  StructuredAgentSessionProviderChildIdentity as ChildIdentity
} from '../host/structured-agent-session-host-types'
import { structuredAgentSessionImmediatePermission } from '../options/structured-agent-session-launch-permission'
import { queuedPermissionCeiling } from '../options/structured-agent-session-queued-permission'

type Journal = StructuredAgentSessionHostSession['journal']
type Limit = NonNullable<ReturnType<typeof queuedPermissionCeiling>>
type Input = { limit: Limit; turnItemId?: string; owner?: ChildIdentity; accepted?: true }

// The message owns the limit until its running turn is published. A steer joins that
// turn independently so rejecting it can only withdraw its own contribution.
const inputs = new WeakMap<Journal, Map<string, Input>>()

function activeLimit(journal?: Journal) {
  const pending = journal && inputs.get(journal)
  if (!pending) {
    return undefined
  }
  let limit: Limit | undefined
  for (const input of pending.values()) {
    limit = queuedPermissionCeiling(limit, input.limit)
  }
  return limit
}

export function observeQueuedPermissions(
  journal: Journal,
  commit: JournalWriterCommit,
  child: ChildIdentity | null | undefined
) {
  const pending = inputs.get(journal)
  if (!pending?.size) {
    return false
  }
  const change = commit.publication
  if (commit.forkInstalled || change?.resetPrompts) {
    pending.clear()
  }
  // Acceptance can precede the running row. Only withdrawal or recovery ends
  // an input here. A live unknown still belongs to the provider.
  for (const { clientMessageId, state, recovered } of change?.promptDispatches ?? []) {
    const input = pending.get(clientMessageId)
    if (!input) {
      continue
    }
    // The handover, including a rebind, identifies the child that actually takes this input.
    if (state === 'pending' && child) {
      input.owner = { fence: child.fence, generation: child.generation }
    } else if (state === 'accepted') {
      input.accepted = true
    } else if (state === 'rejected' || (state === 'unknown' && recovered)) {
      pending.delete(clientMessageId)
    }
  }
  for (const { body, itemId } of change?.items ?? []) {
    const turn = readAgentJournalTurn(body)
    if (!turn) {
      continue
    }
    for (const [id, input] of pending) {
      if (input.turnItemId !== itemId && turn.userItemId !== agentJournalSubmissionKey(id)) {
        continue
      }
      if (turn.state === 'running') {
        input.turnItemId = itemId
      } else {
        pending.delete(id)
      }
    }
  }
  return pending.size === 0
}

// An accepted input with no turn gets no recovery row. Only its own proven exit can release it.
export function retireExitedQueuedPermissions(journal: Journal, ended: ChildIdentity) {
  const pending = inputs.get(journal)
  if (!pending) {
    return
  }
  for (const [id, input] of pending) {
    if (
      input.accepted &&
      input.turnItemId === undefined &&
      input.owner &&
      sameProviderChild(input.owner, ended) &&
      !continuingStructuredAgentSessionInput(journal, id)
    ) {
      pending.delete(id)
    }
  }
  if (!pending.size) {
    inputs.delete(journal)
  }
}

// Retirement runs outside the synchronous journal observer, under the delivery lane.
export function takeSettledPermission(journal: Journal) {
  const pending = inputs.get(journal)
  const queuedSettled = pending?.size === 0 && inputs.delete(journal)
  const botSettled = takeSettledBotInput(journal)
  return (queuedSettled || botSettled) && !pending?.size && !botInputLimit(journal)
}

export function deliveryPermission(deps: StructuredAgentSessionHostDeps, sessionId: string) {
  const record = deps.store.getRecord(sessionId)
  return record ? structuredAgentSessionImmediatePermission(deps, record) : null
}

export function queuedPermissionCheck(
  deps: StructuredAgentSessionHostDeps,
  sessions: Map<string, StructuredAgentSessionHostSession>
): NonNullable<StructuredAgentSessionDeliveryLoopDeps['enforceQueuedPermission']> {
  deps.turnCeiling = (id) => {
    const journal = sessions.get(id)?.journal
    return queuedPermissionCeiling(activeLimit(journal), botInputLimit(journal))
  }
  return async (sessionId, submission, turnItemId) => {
    const journal = sessions.get(sessionId)?.journal
    const record = deps.store.getRecord(sessionId)
    if (!journal || !record) {
      return false
    }
    const id = submission.clientMessageId
    const pending = inputs.get(journal)
    const existing = pending?.get(id)
    if (existing) {
      existing.turnItemId ??= turnItemId ?? undefined
      return true
    }
    const { body, limit } = await readSubmissionPermission(journal, submission)
    if (!limit) {
      return true
    }
    const current = structuredAgentSessionImmediatePermission(deps, record, 'submission')
    if (!current) {
      throw new Error('This agent cannot honor the permission limit of the queued message.')
    }
    // An ordinary live chat pick stays editable while its own reply runs.
    if (submission.queuedMessageId || body?.from || current !== limit) {
      const entries = pending ?? new Map<string, Input>()
      entries.set(id, { limit, turnItemId: turnItemId ?? undefined })
      inputs.set(journal, entries)
    }
    return true
  }
}

// Reuse the submitted ceiling, including picks carried only by older queued cards.
export async function readSubmissionPermission(
  journal: Journal,
  submission: AgentJournalSubmission
) {
  const body = await journal.reads.submissionBody(submission.clientMessageId)
  const card = submission.queuedMessageId
    ? await journal.queuedMessages.get(submission.queuedMessageId)
    : null
  const limit = queuedPermissionCeiling(
    body?.queuedPermissionCeiling,
    card?.targetSelection?.permissionMode
  )
  return { body, limit }
}
