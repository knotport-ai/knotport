// Delegation service operations for `ChatService`: HTTP mutations, local SQLite caching,
// and realtime event subscriptions (`delegation.created` / `delegation.updated`).
import { randomUUID } from 'node:crypto'
import type {
  ChatResult,
  ConversationId,
  DelegationId,
  MessageView,
  ServerMessageId
} from '../../../shared/conversations/chat-view'
import {
  projectDelegationEventSnapshot,
  type DelegationDetailView,
  type DelegationPurpose,
  type DelegationSenderInput,
  type DelegationState,
  type DelegationTargetInput,
  type DelegationView,
  type ParsedChatSyncEvent
} from '../../../shared/conversations/chat-wire'
import { delegationCommentsOf } from '../../../shared/conversations/delegation-comment'
import {
  discussionSteeringOf,
  type CreateDiscussionInput
} from '../../../shared/conversations/discussion'
import type { WithSyncAuth } from '../people-service'
import { listDelegationsLocalFirst } from './chat-local-first-ops'
import { listDelegationsNow, type DelegationsNow } from './chat-delegation-list-now'
import {
  callChatApi,
  CHAT_OFF_RESULT,
  type ActiveChatSession,
  type ChatSessionRunnerCallbacks
} from './chat-session-runner'
import { ChatServiceDiscussionBridge } from './chat-discussion-service-ops'
import type { ChatSyncClient } from './chat-sync-client'

export type DelegationChatEvent = Extract<
  ParsedChatSyncEvent,
  { kind: 'delegation.created' | 'delegation.updated' | 'discussion.updated' }
>

export type DelegationEventListener = (event: DelegationChatEvent) => void

export type ChatDelegationOpsContext = {
  session: ActiveChatSession
  client: ChatSyncClient
  withAuth: WithSyncAuth
  cb: ChatSessionRunnerCallbacks
  now?: () => number
}

type ExpectedGuard = {
  expectedFromState?: DelegationState
  expectedVersion?: number
}

export class ChatServiceDelegationBridge {
  private readonly listeners = new Set<DelegationEventListener>()
  /** Pause, resume, extend, approve and close for delegations that carry a discussion. */
  readonly discussion = new ChatServiceDiscussionBridge(
    (work) => this.run(work),
    (event) => this.notify(event)
  )

  constructor(private readonly getContext: () => ChatDelegationOpsContext | null) {}

  onDelegationEvent(listener: DelegationEventListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  callbacks(): Pick<ChatSessionRunnerCallbacks, 'onDelegationEvent'> {
    return {
      onDelegationEvent: (event) => {
        if (
          event.kind === 'delegation.created' ||
          event.kind === 'delegation.updated' ||
          event.kind === 'discussion.updated'
        ) {
          this.notify(event)
        } else if (event.kind === 'discussion.signoff_policy.updated') {
          this.discussion.signoffChanged(this.getContext()?.cb)
        }
      }
    }
  }

  private notify(event: DelegationChatEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event)
      } catch (error) {
        console.warn('[people-chat] delegation listener failed:', error)
      }
    }
  }

  private async run<T>(
    work: (ctx: ChatDelegationOpsContext) => Promise<ChatResult<T>>
  ): Promise<ChatResult<T>> {
    const ctx = this.getContext()
    if (!ctx) {
      return CHAT_OFF_RESULT
    }
    await ctx.session.store.ready()
    if (!ctx.cb.isCurrent(ctx.session)) {
      return CHAT_OFF_RESULT
    }
    const res = await work(ctx)
    return ctx.cb.isCurrent(ctx.session) ? res : CHAT_OFF_RESULT
  }

  list(args: {
    conversationId: ConversationId
    state?: 'open' | 'settled' | 'all'
    limit?: number
  }): Promise<ChatResult<DelegationView[]>> {
    return this.run((ctx) => listDelegationsLocalFirst(ctx, args))
  }

  /** Asks the server now, and says whether it answered: without it, what is known here may be behind. */
  listNow(args: Parameters<typeof listDelegationsNow>[1]): Promise<ChatResult<DelegationsNow>> {
    return this.run((ctx) => listDelegationsNow(ctx, args))
  }

  get(args: { delegationId: DelegationId }): Promise<ChatResult<DelegationDetailView>> {
    return this.run(async ({ session, client, withAuth, cb }) => {
      const fetched = await callChatApi(session, withAuth, cb, (auth) =>
        client.getDelegation(auth, args)
      )
      if (!cb.isCurrent(session)) {
        return CHAT_OFF_RESULT
      }
      if (fetched.ok) {
        const view = await session.store.upsertDelegation(fetched.value.delegation)
        return {
          ok: true,
          value: {
            delegation: view,
            events: fetched.value.events.map(projectDelegationEventSnapshot),
            steering: discussionSteeringOf(fetched.value.delegation.discussion),
            comments: delegationCommentsOf(fetched.value.delegation.comments)
          }
        }
      }
      const cached = await session.store.getDelegation(args.delegationId)
      if (cached) {
        return { ok: true, value: { delegation: cached, events: [], steering: [], comments: [] } }
      }
      return fetched
    })
  }

  create(args: {
    conversationId: ConversationId
    from?: DelegationSenderInput
    to: DelegationTargetInput
    purpose: DelegationPurpose
    subject: string
    details?: string
    passToOwner?: boolean
    replyToMessageId?: ServerMessageId | null
    parentDelegationId?: DelegationId | null
    discussion?: CreateDiscussionInput
  }): Promise<
    ChatResult<{ delegation: DelegationView; message: MessageView | null; runId?: string }>
  > {
    return this.run<{ delegation: DelegationView; message: MessageView | null; runId?: string }>(
      async ({ session, client, withAuth, cb }) => {
        const created = await callChatApi(session, withAuth, cb, (auth) =>
          client.createDelegation(auth, {
            ...args,
            clientOperationId: randomUUID()
          })
        )
        if (!cb.isCurrent(session)) {
          return CHAT_OFF_RESULT
        }
        if (!created.ok) {
          return created
        }
        await session.store.applyHistoryPage(
          args.conversationId,
          [created.value.message],
          true,
          null
        )
        const view = await session.store.upsertDelegation(created.value.delegation)
        if (!cb.isCurrent(session)) {
          return CHAT_OFF_RESULT
        }
        cb.emit([args.conversationId])
        this.notify({
          kind: 'delegation.created',
          delegation: created.value.delegation,
          event: created.value.event
        })
        return {
          ok: true,
          value: {
            delegation: view,
            message: null,
            ...(created.value.run_id ? { runId: created.value.run_id } : {})
          }
        }
      }
    )
  }

  private mutate(
    runApi: (
      ctx: ChatDelegationOpsContext,
      clientOperationId: string
    ) => Promise<
      ChatResult<{
        delegation: Parameters<ActiveChatSession['store']['upsertDelegation']>[0]
        event: Extract<ParsedChatSyncEvent, { kind: 'delegation.updated' }>['event']
      }>
    >
  ): Promise<ChatResult<DelegationView>> {
    return this.run<DelegationView>(async (ctx) => {
      const res = await runApi(ctx, randomUUID())
      if (!ctx.cb.isCurrent(ctx.session)) {
        return CHAT_OFF_RESULT
      }
      if (!res.ok) {
        return res
      }
      const view = await ctx.session.store.upsertDelegation(res.value.delegation)
      if (!ctx.cb.isCurrent(ctx.session)) {
        return CHAT_OFF_RESULT
      }
      ctx.cb.emit([view.conversationId])
      this.notify({
        kind: 'delegation.updated',
        delegation: res.value.delegation,
        event: res.value.event
      })
      return { ok: true, value: view }
    })
  }

  accept(
    args: { delegationId: DelegationId } & ExpectedGuard
  ): Promise<ChatResult<DelegationView>> {
    return this.mutate(({ session, client, withAuth, cb }, clientOperationId) =>
      callChatApi(session, withAuth, cb, (auth) =>
        client.acceptDelegation(auth, { ...args, clientOperationId })
      )
    )
  }

  askBack(
    args: { delegationId: DelegationId; questionText: string } & ExpectedGuard
  ): Promise<ChatResult<DelegationView>> {
    return this.mutate(({ session, client, withAuth, cb }, clientOperationId) =>
      callChatApi(session, withAuth, cb, (auth) =>
        client.askBackDelegation(auth, { ...args, clientOperationId })
      )
    )
  }

  answer(
    args: { delegationId: DelegationId; answerText: string } & ExpectedGuard
  ): Promise<ChatResult<DelegationView>> {
    return this.mutate(({ session, client, withAuth, cb }, clientOperationId) =>
      callChatApi(session, withAuth, cb, (auth) =>
        client.answerDelegation(auth, { ...args, clientOperationId })
      )
    )
  }

  complete(
    args: {
      delegationId: DelegationId
      resultText?: string | null
      resultAttachmentIds?: readonly string[]
    } & ExpectedGuard
  ): Promise<ChatResult<DelegationView>> {
    return this.mutate(({ session, client, withAuth, cb }, clientOperationId) =>
      callChatApi(session, withAuth, cb, (auth) =>
        client.completeDelegation(auth, { ...args, clientOperationId })
      )
    )
  }

  decline(
    args: { delegationId: DelegationId; reason?: string | null } & ExpectedGuard
  ): Promise<ChatResult<DelegationView>> {
    return this.mutate(({ session, client, withAuth, cb }, clientOperationId) =>
      callChatApi(session, withAuth, cb, (auth) =>
        client.declineDelegation(auth, { ...args, clientOperationId })
      )
    )
  }

  passToPerson(
    args: { delegationId: DelegationId; note?: string | null } & ExpectedGuard
  ): Promise<ChatResult<DelegationView>> {
    return this.mutate(({ session, client, withAuth, cb }, clientOperationId) =>
      callChatApi(session, withAuth, cb, (auth) =>
        client.passToPersonDelegation(auth, { ...args, clientOperationId })
      )
    )
  }

  fail(
    args: { delegationId: DelegationId; reason?: string | null } & ExpectedGuard
  ): Promise<ChatResult<DelegationView>> {
    return this.mutate(({ session, client, withAuth, cb }, clientOperationId) =>
      callChatApi(session, withAuth, cb, (auth) =>
        client.failDelegation(auth, { ...args, clientOperationId })
      )
    )
  }

  withdraw(
    args: { delegationId: DelegationId } & ExpectedGuard
  ): Promise<ChatResult<DelegationView>> {
    return this.mutate(({ session, client, withAuth, cb }, clientOperationId) =>
      callChatApi(session, withAuth, cb, (auth) =>
        client.withdrawDelegation(auth, { ...args, clientOperationId })
      )
    )
  }
}
