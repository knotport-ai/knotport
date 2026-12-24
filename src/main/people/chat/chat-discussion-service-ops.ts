// Discussion controls for `ChatService`: each answers with the delegation snapshot that carries it.
import { randomUUID } from 'node:crypto'
import {
  ClientMessageIdSchema,
  DelegationIdSchema,
  type BotId,
  type ChatResult,
  type ConversationId,
  type DelegationId,
  type ServerMessageId
} from '../../../shared/conversations/chat-view'
import type { DelegationSnapshot, DelegationView } from '../../../shared/conversations/chat-wire'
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
import type { SyncAuth } from '../people-sync-client'
import type { ChatDelegationOpsContext, DelegationChatEvent } from './chat-delegation-service-ops'
import {
  callChatApi,
  CHAT_OFF_RESULT,
  type ChatSessionRunnerCallbacks
} from './chat-session-runner'
import type { ChatSyncClient } from './chat-sync-client'
import type { SignoffPolicyFilter, SignoffPolicyKey } from './chat-sync-discussion-routes'

/** `expectedVersion` is the discussion's own version, not the delegation's. */
export type DiscussionControlArgs = { delegationId: DelegationId; expectedVersion?: number }

type RunWithSession = <T>(
  work: (ctx: ChatDelegationOpsContext) => Promise<ChatResult<T>>
) => Promise<ChatResult<T>>

export class ChatServiceDiscussionBridge {
  constructor(
    private readonly run: RunWithSession,
    private readonly notify: (event: DelegationChatEvent) => void
  ) {}

  /** Rises when one of this owner's sign-off tiers changes, so every open view reads it again. */
  signoffRevision = 0

  signoffChanged(cb?: ChatSessionRunnerCallbacks): void {
    this.signoffRevision += 1
    cb?.emit([])
  }

  private control(
    delegationId: DelegationId,
    call: (
      client: ChatSyncClient,
      auth: SyncAuth,
      clientOperationId: string
    ) => Promise<{ delegation: DelegationSnapshot }>
  ): Promise<ChatResult<DelegationView>> {
    return this.run<DelegationView>(async ({ session, client, withAuth, cb }) => {
      const clientOperationId = randomUUID()
      const res = await callChatApi(session, withAuth, cb, (auth) =>
        call(client, auth, clientOperationId)
      )
      let current = res.ok ? res.value.delegation : null
      if (!res.ok && res.error.kind === 'refused') {
        // The other owner, or the server, moved first: read it again so every surface shows what the
        // discussion really is.
        const fetched = await callChatApi(session, withAuth, cb, (auth) =>
          client.getDelegation(auth, { delegationId })
        )
        current = fetched.ok ? fetched.value.delegation : null
      }
      if (!cb.isCurrent(session)) {
        return CHAT_OFF_RESULT
      }
      if (!current) {
        return res.ok ? CHAT_OFF_RESULT : res
      }
      const view = await session.store.upsertDelegation(current)
      if (!cb.isCurrent(session)) {
        return CHAT_OFF_RESULT
      }
      cb.emit([view.conversationId])
      this.notify({ kind: 'discussion.updated', delegation: current })
      return res.ok ? { ok: true, value: view } : res
    })
  }

  pause(args: DiscussionControlArgs): Promise<ChatResult<DelegationView>> {
    return this.control(args.delegationId, (client, auth, clientOperationId) =>
      client.pauseDiscussion(auth, { ...args, clientOperationId })
    )
  }

  resume(args: DiscussionControlArgs): Promise<ChatResult<DelegationView>> {
    return this.control(args.delegationId, (client, auth, clientOperationId) =>
      client.resumeDiscussion(auth, { ...args, clientOperationId })
    )
  }

  extend(args: DiscussionControlArgs): Promise<ChatResult<DelegationView>> {
    return this.control(args.delegationId, (client, auth, clientOperationId) =>
      client.extendDiscussion(auth, { ...args, clientOperationId })
    )
  }

  /** Goes on, with another window of rounds when the last one is used up. */
  continue(args: DiscussionControlArgs): Promise<ChatResult<DelegationView>> {
    return this.control(args.delegationId, (client, auth, clientOperationId) =>
      client.continueDiscussion(auth, { ...args, clientOperationId })
    )
  }

  /** The owner writes their side's turns themselves until they hand it back. */
  takeOver(args: DiscussionControlArgs): Promise<ChatResult<DelegationView>> {
    return this.control(args.delegationId, (client, auth, clientOperationId) =>
      client.takeOverDiscussion(auth, { ...args, clientOperationId })
    )
  }

  handBack(args: DiscussionControlArgs): Promise<ChatResult<DelegationView>> {
    return this.control(args.delegationId, (client, auth, clientOperationId) =>
      client.handBackDiscussion(auth, { ...args, clientOperationId })
    )
  }

  decide(
    args: DiscussionControlArgs & { action: 'request-changes' | 'decline' | 'stop'; note?: string }
  ): Promise<ChatResult<DelegationView>> {
    return this.control(args.delegationId, (client, auth, clientOperationId) =>
      client.decideDiscussion(auth, { ...args, clientOperationId })
    )
  }

  answerQuestion(args: {
    delegationId: DelegationId
    questionId: string
    answer: string
  }): Promise<ChatResult<DelegationView>> {
    return this.control(args.delegationId, (client, auth, clientOperationId) =>
      client.answerDiscussionQuestion(auth, { ...args, clientOperationId })
    )
  }

  /** The whole record, for the side panel. What it says of the discussion is kept as any other read is. */
  timeline(args: {
    delegationId: DelegationId
  }): Promise<ChatResult<DiscussionTimelineView & { delegation: DelegationView }>> {
    return this.run<DiscussionTimelineView & { delegation: DelegationView }>(
      async ({ session, client, withAuth, cb }) => {
        const res = await callChatApi(session, withAuth, cb, (auth) =>
          client.getDiscussionTimeline(auth, args)
        )
        if (!cb.isCurrent(session)) {
          return CHAT_OFF_RESULT
        }
        if (!res.ok) {
          return res
        }
        const delegation = await session.store.upsertDelegation(res.value.delegation)
        return { ok: true, value: { ...res.value.timeline, delegation } }
      }
    )
  }

  /** One turn the owner writes for the side they took over. It never waits in the outbox: a turn that
   *  is late may no longer be this side's to write. */
  async writeTurn(args: {
    delegationId: DelegationId
    conversationId: ConversationId
    threadId: string
    text: string
  }): Promise<ChatResult<DelegationView>> {
    return this.control(args.delegationId, async (client, auth, clientOperationId) => {
      await client.sendMessage(auth, {
        conversationId: args.conversationId,
        clientMessageId: ClientMessageIdSchema.parse(clientOperationId),
        body: args.text,
        metadata: { thread: { id: args.threadId } },
        discussionMode: 'strict'
      })
      return client.getDelegation(auth, args)
    })
  }

  /** Asks again for the discussion a sent message did not start. */
  retry(args: {
    conversationId: ConversationId
    messageId: ServerMessageId
    body: string
    botIds: readonly BotId[]
  }): Promise<ChatResult<{ trigger: DiscussionTriggerView | null; delegation: DelegationView }>> {
    return this.run<{ trigger: DiscussionTriggerView | null; delegation: DelegationView }>(
      async ({ session, client, withAuth, cb }) => {
        const res = await callChatApi(session, withAuth, cb, (auth) =>
          client.retryDiscussion(auth, args)
        )
        if (!cb.isCurrent(session)) {
          return CHAT_OFF_RESULT
        }
        if (!res.ok) {
          return res
        }
        const { trigger, delegation: snapshot } = res.value
        const delegation = await session.store.upsertDelegation(snapshot)
        if (!cb.isCurrent(session)) {
          return CHAT_OFF_RESULT
        }
        cb.emit([delegation.conversationId])
        this.notify({ kind: 'discussion.updated', delegation: snapshot })
        return { ok: true, value: { trigger, delegation } }
      }
    )
  }

  signoff(args: { delegationId: DelegationId }): Promise<ChatResult<DiscussionSignoffView>> {
    return this.run(({ session, client, withAuth, cb }) =>
      callChatApi(session, withAuth, cb, (auth) => client.getDiscussionSignoff(auth, args))
    )
  }

  setSignoff(args: {
    delegationId: DelegationId
    tier: DiscussionSignoffTier
    scope: DiscussionSignoffScope
  }): Promise<ChatResult<DiscussionSignoffChange>> {
    return this.changeSignoff((client, auth) => client.putDiscussionSignoff(auth, args))
  }

  listSignoffPolicies(
    args: SignoffPolicyFilter
  ): Promise<ChatResult<DiscussionSignoffPolicyView[]>> {
    return this.run(({ session, client, withAuth, cb }) =>
      callChatApi(session, withAuth, cb, (auth) => client.listSignoffPolicies(auth, args))
    )
  }

  effectiveSignoff(args: SignoffPolicyKey): Promise<ChatResult<DiscussionSignoffView>> {
    return this.run(({ session, client, withAuth, cb }) =>
      callChatApi(session, withAuth, cb, (auth) => client.effectiveSignoff(auth, args))
    )
  }

  putSignoffPolicy(
    args: SignoffPolicyKey & { tier: DiscussionSignoffTier; expectedVersion?: number }
  ): Promise<ChatResult<DiscussionSignoffChange>> {
    return this.changeSignoff((client, auth) => client.putSignoffPolicy(auth, args))
  }

  deleteSignoffPolicy(args: SignoffPolicyKey): Promise<ChatResult<DiscussionSignoffChange>> {
    return this.changeSignoff((client, auth) => client.deleteSignoffPolicy(auth, args))
  }

  /** A change may confirm or close discussions that waited for this owner; those are read again here so
   *  every open view shows it at once, without waiting for the sync event. */
  private changeSignoff(
    change: (client: ChatSyncClient, auth: SyncAuth) => Promise<DiscussionSignoffChange>
  ): Promise<ChatResult<DiscussionSignoffChange>> {
    return this.run<DiscussionSignoffChange>(async ({ session, client, withAuth, cb }) => {
      const res = await callChatApi(session, withAuth, cb, (auth) => change(client, auth))
      if (!cb.isCurrent(session)) {
        return CHAT_OFF_RESULT
      }
      if (!res.ok) {
        return res
      }
      this.signoffChanged()
      const touched = await Promise.all(
        res.value.applied.map(async ({ delegationId }) => {
          const fetched = await callChatApi(session, withAuth, cb, (auth) =>
            client.getDelegation(auth, { delegationId: DelegationIdSchema.parse(delegationId) })
          )
          if (!fetched.ok || !cb.isCurrent(session)) {
            return []
          }
          const view = await session.store.upsertDelegation(fetched.value.delegation)
          this.notify({ kind: 'discussion.updated', delegation: fetched.value.delegation })
          return [view.conversationId]
        })
      )
      if (!cb.isCurrent(session)) {
        return CHAT_OFF_RESULT
      }
      cb.emit([...new Set(touched.flat())])
      return res
    })
  }

  /** This owner's yes to one exact draft; the server closes the discussion on the last one. */
  approve(
    args: DiscussionControlArgs & { finalDraftSha256?: string; finalDraftVersion?: number }
  ): Promise<ChatResult<DelegationView>> {
    return this.control(args.delegationId, (client, auth, clientOperationId) =>
      client.approveDiscussion(auth, { ...args, clientOperationId })
    )
  }

  close(
    args: DiscussionControlArgs & { outcome: 'concluded' | 'stopped'; resultText: string }
  ): Promise<ChatResult<DelegationView>> {
    return this.control(args.delegationId, (client, auth, clientOperationId) =>
      client.closeDiscussion(auth, { ...args, clientOperationId })
    )
  }

  /** Words about any delegation, with or without a discussion, from anyone in its chat. */
  comment(args: { delegationId: DelegationId; text: string }): Promise<ChatResult<DelegationView>> {
    return this.control(args.delegationId, (client, auth, clientOperationId) =>
      client.commentDelegation(auth, { ...args, clientOperationId })
    )
  }

  listEvents(args: { delegationId: DelegationId }): Promise<ChatResult<DiscussionEventView[]>> {
    return this.run(({ session, client, withAuth, cb }) =>
      callChatApi(session, withAuth, cb, (auth) => client.listDiscussionEvents(auth, args))
    )
  }
}
