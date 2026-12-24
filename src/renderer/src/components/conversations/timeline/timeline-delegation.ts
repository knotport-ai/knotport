import type { AccountId } from '../../../../../shared/conversations/people'
import type { DelegationView } from '../../../../../shared/conversations/delegation-wire'
import { discussionAwaitsApprovalBy } from '../../../../../shared/conversations/discussion'
import type { TimelineDecision } from '../../native-chat/viewport/timeline/timeline-item'

/** Whether a delegation still needs this viewer to accept, answer or approve something. */
export function timelineDelegationDecision(
  delegation: DelegationView,
  viewer: AccountId | null
): TimelineDecision {
  if (viewer === null) {
    return 'settled'
  }
  const { state, discussion, fromKind, fromAccountId, toKind, toAccountId } = delegation
  const person = (kind: string, id: AccountId): boolean => kind === 'person' && id === viewer
  const answers =
    state === 'asked_back' &&
    delegation.questionAskerId !== viewer &&
    (person(fromKind, fromAccountId) || person(toKind, toAccountId))
  return (state === 'requested' && person(toKind, toAccountId)) ||
    answers ||
    (discussion && discussionAwaitsApprovalBy(discussion, viewer))
    ? 'open'
    : 'settled'
}

export function timelineDelegationSearchText(delegation: DelegationView): string {
  const { details, questionText, resultText } = delegation
  return [details, questionText, resultText].filter(Boolean).join('\n')
}
