// What the People chat API offers for a discussion: its controls, timeline, retry and sign-off tiers.
import type {
  BotId,
  ChatResult,
  ConversationId,
  DelegationId,
  ServerMessageId
} from '../../../shared/conversations/chat-view'
import type { DelegationView } from '../../../shared/conversations/delegation-wire'
import type { DiscussionEventView } from '../../../shared/conversations/discussion-events'
import type {
  DiscussionSignoffChange,
  DiscussionSignoffPolicyView,
  DiscussionSignoffScope,
  DiscussionSignoffTier,
  DiscussionSignoffView
} from '../../../shared/conversations/discussion-signoff-policy'
import type { DiscussionTimelineView } from '../../../shared/conversations/discussion-timeline'
import type { DiscussionTriggerView } from '../../../shared/conversations/discussion-trigger'

/** One of the owner's bots with one other owner, everywhere or in one conversation. */
type SignoffPolicyKey = { botId: string; peerAccountId: string; conversationId?: string | null }

/** `expectedVersion` is the discussion's own version. */
type DiscussionControlArgs = { delegationId: DelegationId; expectedVersion?: number }

export type DiscussionChatApi = {
  pauseDiscussion: (args: DiscussionControlArgs) => Promise<ChatResult<DelegationView>>
  resumeDiscussion: (args: DiscussionControlArgs) => Promise<ChatResult<DelegationView>>
  extendDiscussion: (args: DiscussionControlArgs) => Promise<ChatResult<DelegationView>>
  /** Names the draft the owner read; another one is refused and nothing is approved. */
  approveDiscussion: (
    args: DiscussionControlArgs & { finalDraftSha256?: string; finalDraftVersion?: number }
  ) => Promise<ChatResult<DelegationView>>
  continueDiscussion: (args: DiscussionControlArgs) => Promise<ChatResult<DelegationView>>
  takeOverDiscussion: (args: DiscussionControlArgs) => Promise<ChatResult<DelegationView>>
  handBackDiscussion: (args: DiscussionControlArgs) => Promise<ChatResult<DelegationView>>
  decideDiscussion: (
    args: DiscussionControlArgs & { action: 'request-changes' | 'decline' | 'stop'; note?: string }
  ) => Promise<ChatResult<DelegationView>>
  answerDiscussionQuestion: (args: {
    delegationId: DelegationId
    questionId: string
    answer: string
  }) => Promise<ChatResult<DelegationView>>
  discussionTimeline: (args: {
    delegationId: DelegationId
  }) => Promise<ChatResult<DiscussionTimelineView & { delegation: DelegationView }>>
  /** A turn the owner writes for the side they took over. */
  writeDiscussionTurn: (args: {
    delegationId: DelegationId
    conversationId: ConversationId
    threadId: string
    text: string
  }) => Promise<ChatResult<DelegationView>>
  /** Asks again for the discussion a sent message did not start; a refusal says why again. */
  retryDiscussion: (args: {
    conversationId: ConversationId
    messageId: ServerMessageId
    body: string
    botIds: BotId[]
  }) => Promise<ChatResult<{ trigger: DiscussionTriggerView | null; delegation: DelegationView }>>
  discussionSignoff: (args: {
    delegationId: DelegationId
  }) => Promise<ChatResult<DiscussionSignoffView>>
  setDiscussionSignoff: (args: {
    delegationId: DelegationId
    tier: DiscussionSignoffTier
    scope: DiscussionSignoffScope
  }) => Promise<ChatResult<DiscussionSignoffChange>>
  listSignoffPolicies: (
    args: Partial<SignoffPolicyKey>
  ) => Promise<ChatResult<DiscussionSignoffPolicyView[]>>
  effectiveSignoff: (args: SignoffPolicyKey) => Promise<ChatResult<DiscussionSignoffView>>
  putSignoffPolicy: (
    args: SignoffPolicyKey & { tier: DiscussionSignoffTier; expectedVersion?: number }
  ) => Promise<ChatResult<DiscussionSignoffChange>>
  deleteSignoffPolicy: (args: SignoffPolicyKey) => Promise<ChatResult<DiscussionSignoffChange>>
  closeDiscussion: (
    args: DiscussionControlArgs & { outcome: 'concluded' | 'stopped'; resultText: string }
  ) => Promise<ChatResult<DelegationView>>
  listDiscussionEvents: (args: {
    delegationId: DelegationId
  }) => Promise<ChatResult<DiscussionEventView[]>>
}
