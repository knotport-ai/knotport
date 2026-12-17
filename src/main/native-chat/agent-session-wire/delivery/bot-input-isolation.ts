import { waitsForCodexTurnOptions } from '../options/structured-agent-session-message-options'
import type {
  AgentJournalMessageItem,
  AgentJournalSubmission
} from '../../../../shared/agent-session/journal/agent-session-journal-types'
import { isSessionTainted, prepareAutomationInput } from '../../../security/taint-policy'
import type {
  StructuredAgentSessionHostSession,
  StructuredAgentSessionProviderChild,
  StructuredAgentSessionProviderChildIdentity as ChildIdentity
} from '../host/structured-agent-session-host-types'
import type { StructuredAgentSessionDeliveryLoopDeps } from './structured-agent-session-delivery-loop-deps'

import { sameProviderChild } from '../host/structured-agent-session-provider-child'
import { continuingStructuredAgentSessionInput } from './structured-agent-session-handing-over'
import { agentJournalSubmissionKey } from '../../../../shared/agent-session/journal/agent-session-journal-item-key'
import { readAgentJournalTurn } from '../../../../shared/agent-session/lifecycle/records/agent-session-turn-record'
import type { JournalWriterCommit } from '../../agent-session-journal/journal-writer-changes'
import { queuedPermissionCeiling } from '../options/structured-agent-session-queued-permission'

type Journal = StructuredAgentSessionHostSession['journal']
type Limit = NonNullable<AgentJournalMessageItem['botTurnLimit']>
type Input = {
  limit: Limit
  release?: () => void
  turnItemId?: string
  owner?: ChildIdentity
  accepted?: true
}

const inputs = new WeakMap<Journal, Map<string, Input>>()

export function botInputLimit(journal?: Journal) {
  let limit: Limit | undefined
  for (const input of (journal && inputs.get(journal))?.values() ?? []) {
    limit = queuedPermissionCeiling(limit, input.limit)
  }
  return limit
}

export function takeSettledBotInput(journal: Journal) {
  return inputs.get(journal)?.size === 0 && inputs.delete(journal)
}

function releaseInput(pending: Map<string, Input>, id: string) {
  pending.get(id)?.release?.()
  pending.delete(id)
}

export function clearBotInput(journal: Journal) {
  const pending = inputs.get(journal)
  if (pending) {
    for (const input of pending.values()) {
      input.release?.()
    }
    inputs.delete(journal)
  }
}

/** Only the journal can establish acceptance, withdrawal or the owning turn. */
export function observeBotInputs(
  journal: Journal,
  commit: JournalWriterCommit,
  child?: ChildIdentity | null
) {
  const pending = inputs.get(journal)
  if (!pending?.size) {
    return false
  }
  const change = commit.publication
  if (commit.forkInstalled || change?.resetPrompts) {
    clearBotInput(journal)
    return true
  }
  for (const { clientMessageId, state, recovered } of change?.promptDispatches ?? []) {
    const input = pending.get(clientMessageId)
    if (!input) {
      continue
    }
    if (
      child &&
      !input.accepted &&
      (state === 'pending' || (state === 'accepted' && !input.owner))
    ) {
      input.owner = { fence: child.fence, generation: child.generation }
    }
    if (state === 'accepted') {
      input.accepted = true
    } else if (!input.accepted && (state === 'rejected' || (state === 'unknown' && recovered))) {
      releaseInput(pending, clientMessageId)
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
        releaseInput(pending, id)
      }
    }
  }
  return pending.size === 0
}

/** Before the first turn row, an accepted opener has no completion row to release it. */
export function retireExitedBotInputs(journal: Journal, ended: ChildIdentity) {
  const pending = inputs.get(journal)
  if (!pending) {
    return
  }
  for (const [id, input] of pending) {
    if (
      input.owner &&
      sameProviderChild(input.owner, ended) &&
      !continuingStructuredAgentSessionInput(journal, id)
    ) {
      releaseInput(pending, id)
    }
  }
}

export async function selectBotInput(
  deps: StructuredAgentSessionDeliveryLoopDeps,
  sessionId: string,
  session: StructuredAgentSessionHostSession,
  submission: AgentJournalSubmission,
  turnItemId: string | null
) {
  const { journal } = session
  const id = submission.clientMessageId
  const turn = turnItemId ?? submission.steerIntoTurnItemId
  const existing = inputs.get(journal)?.get(id)
  if (existing) {
    existing.turnItemId ??= turn
    return
  }
  // Send Now consumes a host-authored card under a new client operation ID.
  // Admission strips caller metadata before journaling. The stored body owns the limit.
  if (submission.origin !== 'host' && !submission.queuedMessageId) {
    return
  }
  const body = await journal.reads.submissionBody(id)
  const limit = body?.automationTaint ? 'ask' : body?.botTurnLimit
  if (!limit) {
    return
  }
  if (!deps.immediatePermission?.(sessionId)) {
    throw new Error('This agent cannot enforce the Bot input restriction.')
  }
  const pending = inputs.get(journal) ?? new Map<string, Input>()
  pending.set(id, {
    limit,
    turnItemId: turn,
    release: body?.automationTaint
      ? prepareAutomationInput(sessionId, body.automationTaint)
      : undefined
  })
  inputs.set(journal, pending)
}

export function needsTaintedLaunch(sessionId: string, child: StructuredAgentSessionProviderChild) {
  return isSessionTainted(sessionId) !== Boolean(child.taintedAtLaunch)
}

/** Readiness waits can outlive both the selected input and its child. */
export async function checkBotInputHandover(
  deps: StructuredAgentSessionDeliveryLoopDeps,
  sessionId: string,
  session: StructuredAgentSessionHostSession,
  next: AgentJournalSubmission,
  awaitedChild: StructuredAgentSessionProviderChild,
  waited: boolean,
  turnItemId: string | null
): Promise<'ready' | 'stop' | 'continue'> {
  if ((await deps.enforceQueuedPermission?.(sessionId, next, turnItemId)) === false) {
    return 'stop'
  }
  await selectBotInput(deps, sessionId, session, next, turnItemId)
  if (
    waited ||
    needsTaintedLaunch(sessionId, awaitedChild) ||
    (await deps.childOnOtherAccount?.(sessionId))
  ) {
    // Verify awaited-child identity before rechecking launch permissions or account selection.
    await deps.retireOutgrownChild(sessionId, undefined, next)
    if (session.child !== awaitedChild || awaitedChild.close) {
      return 'continue'
    }
  }
  if (needsTaintedLaunch(sessionId, awaitedChild)) {
    return 'stop'
  }
  if (
    await waitsForCodexTurnOptions(
      deps.record(sessionId),
      session.journal,
      next,
      awaitedChild,
      deps.adapter
    )
  ) {
    return 'stop'
  }
  if (session.child !== awaitedChild || awaitedChild.close) {
    return 'continue'
  }
  return 'ready'
}
