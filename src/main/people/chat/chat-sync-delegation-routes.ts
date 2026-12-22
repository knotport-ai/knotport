// Phase 6a HTTP routes for `/v2/chat/conversations/:id/delegations` and `/v2/chat/delegations/:id/*`.
import type {
  ConversationId,
  DelegationId,
  ServerMessageId
} from '../../../shared/conversations/chat-view'
import {
  acceptDelegationBody,
  answerDelegationBody,
  askBackDelegationBody,
  closeDiscussionBody,
  commentDelegationBody,
  completeDelegationBody,
  createDelegationBody,
  declineDelegationBody,
  discussionControlBody,
  failDelegationBody,
  parseCreateDelegationResponse,
  parseDelegationMutationResponse,
  parseDiscussionMutationResponse,
  parseGetDelegationResponse,
  parseListDelegationsResponse,
  passToPersonDelegationBody,
  withdrawDelegationBody,
  type CreateDelegationResponse,
  type DelegationMutationResponse,
  type DelegationPurpose,
  type DelegationSenderInput,
  type DelegationSnapshot,
  type DelegationState,
  type DelegationTargetInput,
  type DiscussionMutationResponse,
  type GetDelegationResponse
} from '../../../shared/conversations/delegation-wire'
import {
  parseListDiscussionEventsResponse,
  type CreateDiscussionInput,
  type DiscussionEventView
} from '../../../shared/conversations/discussion'
import type { SyncAuth } from '../people-sync-client'

type HttpCall = (
  auth: SyncAuth,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown
) => Promise<unknown>

const enc = encodeURIComponent

type ExpectedGuard = {
  expectedFromState?: DelegationState
  expectedVersion?: number
}

export function chatSyncDelegationRoutes(call: HttpCall) {
  const discussionPath = (delegationId: DelegationId, action: string) =>
    `/v2/chat/delegations/${enc(delegationId)}/discussion/${action}`
  const controlDiscussion = (action: 'pause' | 'resume' | 'extend' | 'approve') => {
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
    approveDiscussion: controlDiscussion('approve'),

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
      ),

    createDelegation: async (
      auth: SyncAuth,
      args: {
        conversationId: ConversationId
        clientOperationId: string
        from?: DelegationSenderInput
        to: DelegationTargetInput
        purpose: DelegationPurpose
        subject: string
        details?: string
        passToOwner?: boolean
        replyToMessageId?: ServerMessageId | null
        parentDelegationId?: DelegationId | null
        discussion?: CreateDiscussionInput
      }
    ): Promise<CreateDelegationResponse> =>
      parseCreateDelegationResponse(
        await call(
          auth,
          'POST',
          `/v2/chat/conversations/${enc(args.conversationId)}/delegations`,
          createDelegationBody(args)
        )
      ),

    listDelegations: async (
      auth: SyncAuth,
      args: { conversationId: ConversationId; state?: 'open' | 'settled' | 'all'; limit?: number }
    ): Promise<DelegationSnapshot[]> => {
      const params = new URLSearchParams()
      if (args.state) {
        params.set('state', args.state)
      }
      if (args.limit !== undefined) {
        params.set('limit', String(args.limit))
      }
      const query = params.size > 0 ? `?${params.toString()}` : ''
      return parseListDelegationsResponse(
        await call(
          auth,
          'GET',
          `/v2/chat/conversations/${enc(args.conversationId)}/delegations${query}`
        )
      )
    },

    getDelegation: async (
      auth: SyncAuth,
      args: { delegationId: DelegationId }
    ): Promise<GetDelegationResponse> =>
      parseGetDelegationResponse(
        await call(auth, 'GET', `/v2/chat/delegations/${enc(args.delegationId)}`)
      ),

    acceptDelegation: async (
      auth: SyncAuth,
      args: { delegationId: DelegationId; clientOperationId: string } & ExpectedGuard
    ): Promise<DelegationMutationResponse> =>
      parseDelegationMutationResponse(
        await call(
          auth,
          'POST',
          `/v2/chat/delegations/${enc(args.delegationId)}/accept`,
          acceptDelegationBody(args.clientOperationId, args)
        )
      ),

    askBackDelegation: async (
      auth: SyncAuth,
      args: {
        delegationId: DelegationId
        clientOperationId: string
        questionText: string
      } & ExpectedGuard
    ): Promise<DelegationMutationResponse> =>
      parseDelegationMutationResponse(
        await call(
          auth,
          'POST',
          `/v2/chat/delegations/${enc(args.delegationId)}/ask-back`,
          askBackDelegationBody(args.clientOperationId, args.questionText, args)
        )
      ),

    answerDelegation: async (
      auth: SyncAuth,
      args: {
        delegationId: DelegationId
        clientOperationId: string
        answerText: string
      } & ExpectedGuard
    ): Promise<DelegationMutationResponse> =>
      parseDelegationMutationResponse(
        await call(
          auth,
          'POST',
          `/v2/chat/delegations/${enc(args.delegationId)}/answer`,
          answerDelegationBody(args.clientOperationId, args.answerText, args)
        )
      ),

    commentDelegation: async (
      auth: SyncAuth,
      args: { delegationId: DelegationId; clientOperationId: string; text: string }
    ): Promise<DiscussionMutationResponse> =>
      parseDiscussionMutationResponse(
        await call(
          auth,
          'POST',
          `/v2/chat/delegations/${enc(args.delegationId)}/comments`,
          commentDelegationBody(args.clientOperationId, args.text)
        )
      ),

    completeDelegation: async (
      auth: SyncAuth,
      args: {
        delegationId: DelegationId
        clientOperationId: string
        resultText?: string | null
        resultAttachmentIds?: readonly string[]
      } & ExpectedGuard
    ): Promise<DelegationMutationResponse> =>
      parseDelegationMutationResponse(
        await call(
          auth,
          'POST',
          `/v2/chat/delegations/${enc(args.delegationId)}/complete`,
          completeDelegationBody(
            args.clientOperationId,
            { resultText: args.resultText, resultAttachmentIds: args.resultAttachmentIds },
            args
          )
        )
      ),

    declineDelegation: async (
      auth: SyncAuth,
      args: {
        delegationId: DelegationId
        clientOperationId: string
        reason?: string | null
      } & ExpectedGuard
    ): Promise<DelegationMutationResponse> =>
      parseDelegationMutationResponse(
        await call(
          auth,
          'POST',
          `/v2/chat/delegations/${enc(args.delegationId)}/decline`,
          declineDelegationBody(args.clientOperationId, args.reason, args)
        )
      ),

    passToPersonDelegation: async (
      auth: SyncAuth,
      args: {
        delegationId: DelegationId
        clientOperationId: string
        note?: string | null
      } & ExpectedGuard
    ): Promise<DelegationMutationResponse> =>
      parseDelegationMutationResponse(
        await call(
          auth,
          'POST',
          `/v2/chat/delegations/${enc(args.delegationId)}/pass-to-person`,
          passToPersonDelegationBody(args.clientOperationId, args.note, args)
        )
      ),

    failDelegation: async (
      auth: SyncAuth,
      args: {
        delegationId: DelegationId
        clientOperationId: string
        reason?: string | null
      } & ExpectedGuard
    ): Promise<DelegationMutationResponse> =>
      parseDelegationMutationResponse(
        await call(
          auth,
          'POST',
          `/v2/chat/delegations/${enc(args.delegationId)}/fail`,
          failDelegationBody(args.clientOperationId, args.reason, args)
        )
      ),

    withdrawDelegation: async (
      auth: SyncAuth,
      args: { delegationId: DelegationId; clientOperationId: string } & ExpectedGuard
    ): Promise<DelegationMutationResponse> =>
      parseDelegationMutationResponse(
        await call(
          auth,
          'POST',
          `/v2/chat/delegations/${enc(args.delegationId)}/withdraw`,
          withdrawDelegationBody(args.clientOperationId, args)
        )
      )
  }
}
