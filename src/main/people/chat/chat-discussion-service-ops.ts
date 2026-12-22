// Discussion controls for `ChatService`: each answers with the delegation snapshot that carries it.
import { randomUUID } from 'node:crypto'
import type { ChatResult, DelegationId } from '../../../shared/conversations/chat-view'
import type { DelegationSnapshot, DelegationView } from '../../../shared/conversations/chat-wire'
import type { DiscussionEventView } from '../../../shared/conversations/discussion'
import type { SyncAuth } from '../people-sync-client'
import type { ChatDelegationOpsContext, DelegationChatEvent } from './chat-delegation-service-ops'
import { callChatApi, CHAT_OFF_RESULT } from './chat-session-runner'
import type { ChatSyncClient } from './chat-sync-client'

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

  /** This owner's yes to what the bots agreed on; the server closes the discussion on the last one. */
  approve(args: DiscussionControlArgs): Promise<ChatResult<DelegationView>> {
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
