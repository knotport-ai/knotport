// A discussion's steps, from its ledger, its turns, what people wrote to it and what its bot reported.
import type { DelegationView } from '../../../../shared/conversations/delegation-wire'
import {
  discussionAwaitsApprovalBy,
  discussionWaitsOnBot,
  type DiscussionView
} from '../../../../shared/conversations/discussion'
import type { DiscussionEventView } from '../../../../shared/conversations/discussion-events'
import {
  bot,
  commentSteps,
  inOrder,
  PAIR,
  person,
  timeOf,
  words,
  type ChainActor,
  type ChainStep,
  type DelegationChainInput
} from './delegation-item-chain-step'

export function discussionChain(
  input: DelegationChainInput,
  discussion: DiscussionView
): ChainStep[] {
  const { delegation, turns, steering, reports } = input
  const events = [...input.discussionEvents].sort(
    (left, right) => (timeOf(left.createdAt) ?? 0) - (timeOf(right.createdAt) ?? 0)
  )
  const steps = commentSteps(input.comments)
  const starter = bot(discussion.initiatorBotId)
  const invited = bot(discussion.inviteeBotId)

  // A turn both owners were asked to approve is what the bots agreed on.
  const proposedTurns = new Set(
    events.flatMap(({ kind, payload, turnIndex }) =>
      kind === 'paused' && payload.reason === 'approval' && turnIndex !== null ? [turnIndex] : []
    )
  )
  if (discussion.approval) {
    proposedTurns.add(discussion.turnCount)
  }
  for (const turn of turns) {
    steps.push({
      key: `turn:${turn.index}`,
      kind: proposedTurns.has(turn.index) ? 'proposed' : 'turn',
      actor: bot(turn.botId),
      at: timeOf(turn.createdAt),
      turn: turn.index,
      ...words(turn.text)
    })
  }
  for (const report of reports) {
    steps.push({
      key: `message:${report.messageId}`,
      kind: 'reported',
      actor: bot(report.botId),
      at: timeOf(report.createdAt),
      ...words(report.text)
    })
  }
  for (const message of steering) {
    steps.push({
      key: `message:${message.messageId}`,
      kind: 'steered',
      actor: message.accountId ? person(message.accountId) : PAIR,
      at: timeOf(message.createdAt),
      ...words(message.text)
    })
  }

  const known = new Set(steps.map(({ key }) => key))
  for (const event of events) {
    const step = ledgerStep(event, discussion, invited)
    if (step && !known.has(step.key)) {
      known.add(step.key)
      steps.push(step)
    }
  }

  if (!steps.some(({ kind }) => kind === 'opened')) {
    const at = timeOf(delegation.createdAt)
    steps.push({ key: 'opened', kind: 'opened', actor: starter, at, target: invited })
  }
  // The approvals that count now; the ledger also keeps those of an agreement that was changed since.
  for (const { accountId, approvedAt } of discussion.approval?.approved ?? []) {
    const recorded = events.some(
      ({ kind, actorAccountId, turnIndex }) =>
        kind === 'approved' &&
        actorAccountId === accountId &&
        (turnIndex === null || turnIndex === discussion.turnCount)
    )
    if (!recorded) {
      steps.push({
        key: `approved:${accountId}`,
        kind: 'approved',
        actor: person(accountId),
        at: timeOf(approvedAt ?? delegation.updatedAt)
      })
    }
  }
  if (discussion.phase === 'closed' && !events.some(({ kind }) => kind === 'closed')) {
    const at = timeOf(delegation.settledAt ?? delegation.updatedAt)
    steps.push({ key: 'closed', kind: 'settled', actor: PAIR, at })
  }
  return [...inOrder(steps), ...discussionNext(delegation, discussion)]
}

/** One ledger entry as a step. A turn, report or steering message has the key its text would have. */
function ledgerStep(
  event: DiscussionEventView,
  discussion: DiscussionView,
  invited: ChainActor
): ChainStep | null {
  const { actorKind, actorAccountId, actorBotId, payload, turnIndex } = event
  const actor =
    actorKind === 'person' && actorAccountId
      ? person(actorAccountId)
      : actorKind === 'bot' && actorBotId
        ? bot(actorBotId)
        : PAIR
  const step = { key: event.id, actor, at: timeOf(event.createdAt) }
  switch (event.kind) {
    case 'opened':
      return { ...step, kind: 'opened', target: invited }
    case 'turn_posted':
      return turnIndex === null
        ? null
        : { ...step, key: `turn:${turnIndex}`, kind: 'turn', turn: turnIndex }
    case 'reported': {
      const key =
        typeof payload.message_id === 'string' ? `message:${payload.message_id}` : step.key
      return { ...step, key, kind: 'reported' }
    }
    case 'paused':
      // The proposal before it and the approvals after it say this one.
      return payload.reason === 'approval'
        ? null
        : {
            ...step,
            kind: 'paused',
            ...(typeof payload.reason === 'string' ? { reason: payload.reason } : {})
          }
    case 'resumed':
      return typeof payload.steering_message_id === 'string'
        ? { ...step, key: `message:${payload.steering_message_id}`, kind: 'steered' }
        : { ...step, kind: 'resumed' }
    case 'extended':
      return { ...step, kind: 'extended' }
    case 'approved':
      return { ...step, kind: 'approved' }
    case 'closed': {
      const stopped = (payload.outcome ?? discussion.outcome) === 'stopped'
      return stopped && actor.kind === 'person'
        ? { ...step, kind: discussion.approval ? 'declined' : 'ended' }
        : { ...step, kind: 'settled', actor: PAIR }
    }
    default:
      return null
  }
}

/** Whom the discussion waits for, one step for each. */
function discussionNext(delegation: DelegationView, discussion: DiscussionView): ChainStep[] {
  const { fromBotId, fromAccountId, toAccountId } = delegation
  if (discussion.phase === 'closed') {
    return []
  }
  if (discussion.phase === 'active') {
    return discussion.nextSpeakerBotId
      ? [{ key: 'next', kind: 'nextTurn', actor: bot(discussion.nextSpeakerBotId), at: null }]
      : []
  }
  if (discussion.pauseReason === 'approval') {
    return [...new Set([fromAccountId, toAccountId])]
      .filter((accountId) => discussionAwaitsApprovalBy(discussion, accountId))
      .map((accountId) => ({
        key: `awaits:${accountId}`,
        kind: 'awaitsApproval',
        actor: person(accountId),
        at: null
      }))
  }
  const waitsOn = discussionWaitsOnBot(discussion)
  return waitsOn
    ? [
        {
          key: 'next',
          kind: 'awaitsRestart',
          actor: person(waitsOn === fromBotId ? fromAccountId : toAccountId),
          at: null
        }
      ]
    : []
}
