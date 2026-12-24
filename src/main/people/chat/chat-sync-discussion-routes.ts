// The discussion routes of `/v2/chat`: a discussion's controls, timeline and events, and sign-off tiers.
import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import type {
  ConversationId,
  DelegationId,
  ServerMessageId
} from '../../../shared/conversations/chat-view'
import {
  approveDiscussionBody,
  closeDiscussionBody,
  DelegationSnapshotWire,
  discussionControlBody,
  parseDiscussionMutationResponse,
  type DelegationSnapshot,
  type DiscussionMutationResponse
} from '../../../shared/conversations/delegation-wire'
import {
  parseListDiscussionEventsResponse,
  type DiscussionEventView
} from '../../../shared/conversations/discussion-events'
import {
  DiscussionTriggerWire,
  toDiscussionTriggerView,
  type DiscussionTriggerView
} from '../../../shared/conversations/discussion-trigger'
import {
  parseEffectiveSignoff,
  parseListSignoffPolicies,
  parseSignoffChange,
  type DiscussionSignoffChange,
  type DiscussionSignoffPolicyView,
  type DiscussionSignoffScope,
  type DiscussionSignoffTier,
  type DiscussionSignoffView
} from '../../../shared/conversations/discussion-signoff-policy'
import {
  parseDiscussionTimeline,
  type DiscussionTimelineView
} from '../../../shared/conversations/discussion-timeline'
import { buildQuery } from './chat-http-request'
import type { SyncAuth } from '../people-sync-client'

export type HttpCall = (
  auth: SyncAuth,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown
) => Promise<unknown>

const enc = encodeURIComponent

/** One owner's bot with one other owner, everywhere or in one conversation. */
export type SignoffPolicyKey = {
  botId: string
  peerAccountId: string
  conversationId?: string | null
}
export type SignoffPolicyFilter = Partial<SignoffPolicyKey>

const policyQuery = (args: SignoffPolicyFilter): string =>
  buildQuery({
    bot_id: args.botId,
    peer_account_id: args.peerAccountId,
    conversation_id: args.conversationId
  })

const RetryDiscussionResponseWire = lazyZodSchema(() =>
  z.object({ discussion_trigger: DiscussionTriggerWire, delegation: DelegationSnapshotWire })
)

export function chatSyncDiscussionRoutes(call: HttpCall) {
  const discussionPath = (delegationId: DelegationId, action: string) =>
    `/v2/chat/delegations/${enc(delegationId)}/discussion/${action}`
  const policies = '/v2/chat/discussion-signoff-policies'
  const controlDiscussion = (
    action: 'pause' | 'resume' | 'continue' | 'extend' | 'take-over' | 'hand-back'
  ) => {
    return async (
      auth: SyncAuth,
      args: { delegationId: DelegationId; clientOperationId: string; expectedVersion?: number }
    ): Promise<DiscussionMutationResponse> =>
      parseDiscussionMutationResponse(
        await call(
          auth,
          'POST',
          discussionPath(args.delegationId, action),
          discussionControlBody(args)
        )
      )
  }
  return {
    pauseDiscussion: controlDiscussion('pause'),
    resumeDiscussion: controlDiscussion('resume'),
    extendDiscussion: controlDiscussion('extend'),
    continueDiscussion: controlDiscussion('continue'),
    takeOverDiscussion: controlDiscussion('take-over'),
    handBackDiscussion: controlDiscussion('hand-back'),

    approveDiscussion: async (
      auth: SyncAuth,
      args: { delegationId: DelegationId } & Parameters<typeof approveDiscussionBody>[0]
    ): Promise<DiscussionMutationResponse> =>
      parseDiscussionMutationResponse(
        await call(
          auth,
          'POST',
          discussionPath(args.delegationId, 'approve'),
          approveDiscussionBody(args)
        )
      ),

    decideDiscussion: async (
      auth: SyncAuth,
      args: {
        delegationId: DelegationId
        clientOperationId: string
        expectedVersion?: number
        action: 'request-changes' | 'decline' | 'stop'
        note?: string
      }
    ): Promise<DiscussionMutationResponse> =>
      parseDiscussionMutationResponse(
        await call(auth, 'POST', discussionPath(args.delegationId, args.action), {
          ...discussionControlBody(args),
          ...(args.note ? { note: args.note } : {})
        })
      ),

    answerDiscussionQuestion: async (
      auth: SyncAuth,
      args: {
        delegationId: DelegationId
        clientOperationId: string
        questionId: string
        answer: string
      }
    ): Promise<DiscussionMutationResponse> =>
      parseDiscussionMutationResponse(
        await call(
          auth,
          'POST',
          discussionPath(args.delegationId, `questions/${enc(args.questionId)}/answer`),
          { ...discussionControlBody(args), answer: args.answer }
        )
      ),

    getDiscussionTimeline: async (
      auth: SyncAuth,
      args: { delegationId: DelegationId }
    ): Promise<{ delegation: DelegationSnapshot; timeline: DiscussionTimelineView }> =>
      parseDiscussionTimeline(
        await call(auth, 'GET', discussionPath(args.delegationId, 'timeline'))
      ),

    retryDiscussion: async (
      auth: SyncAuth,
      args: { conversationId: ConversationId; messageId: ServerMessageId },
      signatures: Record<string, unknown> = {}
    ): Promise<{ trigger: DiscussionTriggerView | null; delegation: DelegationSnapshot }> => {
      const raw = await call(
        auth,
        'POST',
        `/v2/chat/conversations/${enc(args.conversationId)}/messages/${enc(args.messageId)}/discussion`,
        signatures
      )
      const wire = RetryDiscussionResponseWire.parse(raw)
      return {
        trigger: toDiscussionTriggerView(wire.discussion_trigger),
        delegation: wire.delegation
      }
    },

    putDiscussionSignoff: async (
      auth: SyncAuth,
      args: {
        delegationId: DelegationId
        tier: DiscussionSignoffTier
        scope: DiscussionSignoffScope
      }
    ): Promise<DiscussionSignoffChange> =>
      parseSignoffChange(
        await call(auth, 'PUT', discussionPath(args.delegationId, 'signoff-policy'), {
          tier: args.tier,
          scope: args.scope
        })
      ),

    getDiscussionSignoff: async (
      auth: SyncAuth,
      args: { delegationId: DelegationId }
    ): Promise<DiscussionSignoffView> =>
      parseEffectiveSignoff(
        await call(auth, 'GET', discussionPath(args.delegationId, 'signoff-policy'))
      ),

    listSignoffPolicies: async (
      auth: SyncAuth,
      args: SignoffPolicyFilter
    ): Promise<DiscussionSignoffPolicyView[]> =>
      parseListSignoffPolicies(await call(auth, 'GET', `${policies}${policyQuery(args)}`)),

    effectiveSignoff: async (
      auth: SyncAuth,
      args: SignoffPolicyKey
    ): Promise<DiscussionSignoffView> =>
      parseEffectiveSignoff(await call(auth, 'GET', `${policies}/effective${policyQuery(args)}`)),

    putSignoffPolicy: async (
      auth: SyncAuth,
      args: SignoffPolicyKey & { tier: DiscussionSignoffTier; expectedVersion?: number }
    ): Promise<DiscussionSignoffChange> =>
      parseSignoffChange(
        await call(auth, 'PUT', policies, {
          bot_id: args.botId,
          peer_account_id: args.peerAccountId,
          conversation_id: args.conversationId ?? null,
          tier: args.tier,
          ...(args.expectedVersion !== undefined ? { expected_version: args.expectedVersion } : {})
        })
      ),

    deleteSignoffPolicy: async (
      auth: SyncAuth,
      args: SignoffPolicyKey
    ): Promise<DiscussionSignoffChange> =>
      parseSignoffChange(await call(auth, 'DELETE', `${policies}${policyQuery(args)}`)),

    closeDiscussion: async (
      auth: SyncAuth,
      args: {
        delegationId: DelegationId
        clientOperationId: string
        expectedVersion?: number
        outcome: 'concluded' | 'stopped'
        resultText: string
      }
    ): Promise<DiscussionMutationResponse> =>
      parseDiscussionMutationResponse(
        await call(
          auth,
          'POST',
          discussionPath(args.delegationId, 'close'),
          closeDiscussionBody(args)
        )
      ),

    listDiscussionEvents: async (
      auth: SyncAuth,
      args: { delegationId: DelegationId }
    ): Promise<DiscussionEventView[]> =>
      parseListDiscussionEventsResponse(
        await call(auth, 'GET', discussionPath(args.delegationId, 'events'))
      )
  }
}
