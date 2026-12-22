// Who did what in one delegation or discussion, oldest first, and whom it waits for now. Everything here
// is what the chat's members can read already: the two ledgers, the turns, and messages in the chat.
import type { DelegationEventView } from '../../../../shared/conversations/delegation-wire'
import {
  bot,
  commentSteps,
  delegationFrom,
  delegationTo,
  inOrder,
  partyOf,
  timeOf,
  words,
  type ChainStep,
  type ChainStepKind,
  type DelegationChainInput
} from './delegation-item-chain-step'
import { discussionChain } from './discussion-item-chain'

export function buildDelegationChain(input: DelegationChainInput): ChainStep[] {
  const { discussion } = input.delegation
  return discussion ? discussionChain(input, discussion) : requestChain(input)
}

const REQUEST_STEPS: Record<DelegationEventView['eventKind'], ChainStepKind> = {
  created: 'asked',
  accepted: 'accepted',
  asked_back: 'askedBack',
  answered: 'answered',
  completed: 'completed',
  declined: 'declined',
  passed_to_person: 'passed',
  failed: 'failed',
  withdrawn: 'withdrawn'
}

function requestChain({
  delegation,
  delegationEvents,
  comments
}: DelegationChainInput): ChainStep[] {
  const from = delegationFrom(delegation)
  const to = delegationTo(delegation)
  const steps = delegationEvents.map((event): ChainStep => {
    const { payload } = event
    const kind = REQUEST_STEPS[event.eventKind]
    // Passed on, it was first asked of the bot that passed it.
    const target =
      kind === 'asked' && delegation.passedFromBotId ? bot(delegation.passedFromBotId) : to
    return {
      key: event.id,
      kind,
      actor: partyOf(event.actorKind, event.actorAccountId, event.actorBotId),
      at: timeOf(event.createdAt),
      ...(kind === 'asked' || kind === 'passed' ? { target } : {}),
      ...words(
        payload.question_text ??
          payload.answer_text ??
          payload.result_text ??
          payload.reason ??
          payload.note
      )
    }
  })
  const has = (...kinds: ChainStepKind[]): boolean => steps.some(({ kind }) => kinds.includes(kind))
  if (!has('asked')) {
    steps.push({
      key: 'asked',
      kind: 'asked',
      actor: from,
      at: timeOf(delegation.createdAt),
      target: delegation.passedFromBotId ? bot(delegation.passedFromBotId) : to
    })
  }
  // The delegation is read before its events are, and without them when they cannot be.
  const settledAt = timeOf(delegation.settledAt ?? delegation.updatedAt)
  switch (delegation.state) {
    case 'done':
      if (!has('completed')) {
        const text = words(delegation.resultText)
        steps.push({ key: 'done', kind: 'completed', actor: to, at: settledAt, ...text })
      }
      break
    case 'declined':
    case 'failed':
      if (!has(delegation.state)) {
        const text = words(delegation.declineReason)
        steps.push({ key: 'closed', kind: delegation.state, actor: to, at: settledAt, ...text })
      }
      break
    case 'withdrawn':
      if (!has('withdrawn')) {
        steps.push({ key: 'closed', kind: 'withdrawn', actor: from, at: settledAt })
      }
      break
    case 'asked_back':
      if (!has('askedBack')) {
        const text = words(delegation.questionText)
        steps.push({ key: 'askedBack', kind: 'askedBack', actor: to, at: settledAt, ...text })
      }
      steps.push({ key: 'next', kind: 'awaitsAnswer', actor: from, at: null })
      break
    case 'requested':
      steps.push({ key: 'next', kind: 'awaitsStart', actor: to, at: null })
      break
    case 'accepted':
      steps.push({ key: 'next', kind: 'working', actor: to, at: null })
      break
  }
  return inOrder([...steps, ...commentSteps(comments)])
}
