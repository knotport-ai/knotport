// One step of what happened in a delegation or discussion, and what its history is read from.
import type { DelegationCommentView } from '../../../../shared/conversations/delegation-comment'
import type {
  DelegationEventView,
  DelegationView
} from '../../../../shared/conversations/delegation-wire'
import type { DiscussionSteeringView } from '../../../../shared/conversations/discussion'
import type { DiscussionEventView } from '../../../../shared/conversations/discussion-events'
import type { DiscussionTurn } from '../people/delegations/use-discussion-turns'

export type ChainActor =
  | { kind: 'person'; accountId: string }
  | { kind: 'bot'; botId: string }
  /** The discussion itself, where the service acted and no one person or bot did. */
  | { kind: 'pair' }

export type ChainStepKind =
  | 'asked'
  | 'accepted'
  | 'askedBack'
  | 'answered'
  | 'completed'
  | 'declined'
  | 'passed'
  | 'failed'
  | 'withdrawn'
  | 'opened'
  | 'turn'
  | 'proposed'
  | 'steered'
  | 'commented'
  | 'paused'
  | 'resumed'
  | 'extended'
  | 'approved'
  | 'ended'
  | 'settled'
  | 'reported'
  | 'awaitsApproval'
  | 'awaitsRestart'
  | 'awaitsAnswer'
  | 'awaitsStart'
  | 'nextTurn'
  | 'working'

export type ChainStep = {
  key: string
  kind: ChainStepKind
  actor: ChainActor
  /** Null for what has not happened yet. */
  at: number | null
  /** What was written, in the words of whoever wrote it. */
  text?: string
  /** Whom it was asked of, opened with or passed to. */
  target?: ChainActor
  turn?: number
  /** Why the service paused it. */
  reason?: string
}

export type ChainReport = { messageId: string; botId: string; text: string; createdAt: string }

export type DelegationChainInput = {
  delegation: DelegationView
  delegationEvents: readonly DelegationEventView[]
  discussionEvents: readonly DiscussionEventView[]
  turns: readonly DiscussionTurn[]
  steering: readonly DiscussionSteeringView[]
  /** What people wrote under the item itself. */
  comments: readonly DelegationCommentView[]
  /** What the opening bot told the chat about it. */
  reports: readonly ChainReport[]
}

/** Steps of one moment, in the order the service writes them; its ledger does not order equal times. */
const RANK: Partial<Record<ChainStepKind, number>> = {
  opened: 0,
  asked: 0,
  steered: 1,
  turn: 2,
  proposed: 2,
  approved: 4,
  ended: 5,
  settled: 5,
  reported: 6
}

export const person = (accountId: string): ChainActor => ({ kind: 'person', accountId })
export const bot = (botId: string): ChainActor => ({ kind: 'bot', botId })
export const PAIR: ChainActor = { kind: 'pair' }

export const timeOf = (value: string | null | undefined): number | null => {
  const at = value ? Date.parse(value) : Number.NaN
  return Number.isFinite(at) ? at : null
}

export const words = (value: unknown): { text?: string } =>
  typeof value === 'string' && value.trim() ? { text: value.trim() } : {}

export const partyOf = (
  kind: 'person' | 'bot',
  accountId: string,
  botId: string | null
): ChainActor => (kind === 'bot' && botId ? bot(botId) : person(accountId))

export const delegationFrom = (delegation: DelegationView): ChainActor =>
  partyOf(delegation.fromKind, delegation.fromAccountId, delegation.fromBotId)

export const delegationTo = (delegation: DelegationView): ChainActor =>
  partyOf(delegation.toKind, delegation.toAccountId, delegation.toBotId)

export const commentSteps = (comments: readonly DelegationCommentView[]): ChainStep[] =>
  comments.map(({ id, accountId, text, steers, createdAt }) => ({
    key: `comment:${id}`,
    kind: steers ? 'steered' : 'commented',
    actor: person(accountId),
    at: timeOf(createdAt),
    ...words(text)
  }))

/** Oldest first; what has no time yet stays last, in the order given. */
export function inOrder(steps: readonly ChainStep[]): ChainStep[] {
  const rank = (step: ChainStep): number => RANK[step.kind] ?? 3
  return [...steps].sort((left, right) =>
    left.at === null || right.at === null
      ? Number(left.at === null) - Number(right.at === null)
      : left.at - right.at || rank(left) - rank(right)
  )
}
