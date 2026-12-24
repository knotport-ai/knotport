// What a delegation asks the viewer while it needs them, in the shape of a bot item's question, so the
// panel's row and the opened item draw it as they draw any other.
import type { Translate } from '@/i18n/use-translate'
import type { BotItem } from '../../../../shared/bots/bot-items'
import type { BotItemQuestionShape } from '../../../../shared/bots/bot-item-ask'
import {
  discussionAwaitsAnswerBy,
  discussionAwaitsApprovalBy
} from '../../../../shared/conversations/discussion'
import type { DelegationView } from '../../../../shared/conversations/delegation-wire'
import type { AccountId } from '../../../../shared/conversations/people'
import type { ChainStep } from './delegation-item-chain-step'
import { delegationPanelBucket } from './delegation-panel-fusion'

/** An agreement to approve, a stopped discussion to continue, a request to take, a question to answer,
 *  or a turn the viewer writes themselves. */
export type DelegationAskKind = 'approval' | 'restart' | 'request' | 'answer' | 'turn'

/** Null while it does not wait for the viewer. */
export function delegationAskKind(
  delegation: DelegationView,
  viewerAccountId: AccountId
): DelegationAskKind | null {
  if (delegationPanelBucket(delegation, viewerAccountId) !== 'needs_you') {
    return null
  }
  const { discussion } = delegation
  if (discussion) {
    return discussionAwaitsApprovalBy(discussion, viewerAccountId)
      ? 'approval'
      : discussionAwaitsAnswerBy(discussion, viewerAccountId)
        ? 'answer'
        : discussion.awaitingPersonAccountId === viewerAccountId
          ? 'turn'
          : 'restart'
  }
  return delegation.state === 'asked_back' ? 'answer' : 'request'
}

/** The labels a press on one of the ask's rows sends back. */
export function delegationAskReplies(t: Translate) {
  return {
    approve: t('people.discussion.approve', 'Approve'),
    requestChanges: t('people.discussion.requestChanges', 'Request changes'),
    decline: t('people.discussion.decline', 'Decline'),
    continue: t('people.discussion.continue', 'Continue'),
    end: t('people.discussion.end', 'End'),
    accept: t('conversations.delegation.accept', 'Accept')
  }
}

export function delegationAskShape(
  kind: DelegationAskKind,
  questionText: string | null,
  t: Translate
): BotItemQuestionShape {
  const words = delegationAskReplies(t)
  const ask = (question: string, recommended: string, ...others: string[]) => ({
    body: '',
    decisions: [
      {
        question,
        replies: [
          { label: recommended, recommended: true },
          ...others.map((label) => ({ label, recommended: false }))
        ]
      }
    ]
  })
  switch (kind) {
    case 'approval':
      return ask(
        t('conversations.item.ask.approve', 'Approve this agreement?'),
        words.approve,
        words.requestChanges,
        words.decline
      )
    case 'restart':
      return ask(
        t('conversations.item.ask.continue', 'Continue this discussion?'),
        words.continue,
        words.end
      )
    case 'request':
      return ask(
        t('conversations.item.ask.accept', 'Accept this request?'),
        words.accept,
        words.decline
      )
    case 'answer': {
      const question =
        questionText?.trim() ||
        t('conversations.item.step.awaitsYourAnswer', 'Waiting for your answer')
      return { body: '', decisions: [{ question, replies: [] }] }
    }
    case 'turn':
      return {
        body: '',
        decisions: [
          { question: t('conversations.item.ask.turn', 'Your turn to write'), replies: [] }
        ]
      }
  }
}

/** Only an answer in the viewer's own words is not a decision between options. */
export function delegationAskIntent(kind: DelegationAskKind): 'decision' | null {
  return kind === 'answer' || kind === 'turn' ? null : 'decision'
}

/** The ask as a bot item carries its question, for the row's second line and its hover card. */
export function delegationRowQuestion(
  delegation: DelegationView,
  viewerAccountId: AccountId,
  t: Translate
): NonNullable<BotItem['question']> | null {
  const kind = delegationAskKind(delegation, viewerAccountId)
  if (!kind) {
    return null
  }
  const { decisions } = delegationAskShape(kind, delegation.questionText, t)
  const intent = delegationAskIntent(kind)
  return {
    eventId: delegation.id,
    text: decisions[0]?.question ?? '',
    gist: '',
    decisions,
    ...(intent ? { intent } : {})
  }
}

/** Takes what the ask's card says out of the activity: the viewer's own wait, and the proposal or
 *  question it is about, which an item shows once, last. */
export function splitDelegationAsk(
  steps: readonly ChainStep[],
  kind: DelegationAskKind | null,
  viewerAccountId: AccountId
): { history: readonly ChainStep[]; source: ChainStep | null } {
  if (!kind) {
    return { history: steps, source: null }
  }
  const about = kind === 'approval' ? 'proposed' : kind === 'answer' ? 'askedBack' : null
  const source = steps.findLast((step) => step.kind === about) ?? null
  const history = steps.filter(
    (step) =>
      step !== source &&
      !(
        step.at === null &&
        step.actor.kind === 'person' &&
        step.actor.accountId === viewerAccountId
      )
  )
  return { history, source }
}
