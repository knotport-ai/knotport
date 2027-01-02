// Direct 1:1 and unified group messaging service for the signed-in Knotport account.
import { hasMessageAttachments } from '../../../shared/conversations/chat-attachments'
import { AccountIdSchema, type AccountId } from '../../../shared/conversations/people'
import type {
  ChatChangedEvent,
  ChatHistoryPage,
  ChatResult,
  ChatSnapshot,
  ClientMessageId,
  ConversationId,
  EditMessageArgs,
  DirectConversationView,
  MessageMentionView,
  MessageView,
  RetryMessageArgs
} from '../../../shared/conversations/chat-view'
import { clearMarkedUnreadOp } from './chat-preference-ops'
import * as groupOps from './chat-group-service-ops'
import { ChatServiceDelegationBridge } from './chat-delegation-service-ops'
import {
  changeMessageOp,
  loadHistoryPageLocalFirst,
  openDirectConversationOp
} from './chat-local-first-ops'
import { ChatServiceActiveRunControl } from './chat-service-active-run-control'
import { ChatServiceAgentRunBridge } from './chat-service-agent-runs'
import { ConversationChangeFeed } from './conversation-change-feed'
import { scheduleChatSessionPollIfNeeded } from './chat-session-poll'
import {
  CHAT_OFF_RESULT,
  CHAT_POLL_MS,
  createActiveChatSession,
  emitHydratedFromStoreIfNeeded,
  enqueueChatSyncWork,
  type ActiveChatSession,
  type ChatSessionRunnerCallbacks
} from './chat-session-runner'
import { runChatSyncCycle } from './chat-session-sync'
import type { ChatServicePorts } from './chat-service-ports'
import { chatSessionSnapshot } from './chat-session-snapshot'

export { type ChatServicePorts } from './chat-service-ports'

export { CHAT_POLL_MS }

type MessageTarget = Pick<EditMessageArgs, 'conversationId' | 'messageId'>

export class ChatService {
  private session: ActiveChatSession | null = null
  private closed = false
  private revision = 0
  private readonly cb: ChatSessionRunnerCallbacks
  readonly conversationChanges = new ConversationChangeFeed()
  readonly agentRuns = new ChatServiceAgentRunBridge(
    () => this.session,
    (conversationId, pushedMessages) => this.emit([conversationId], pushedMessages),
    (conversationId, runId) => this.runControl.requesterUnknown(conversationId, runId)
  )
  private readonly opsContext = () =>
    this.session
      ? {
          session: this.session,
          client: this.ports.client,
          withAuth: this.session.withAuth,
          cb: this.cb,
          now: this.ports.now ?? Date.now
        }
      : null
  readonly runControl = new ChatServiceActiveRunControl(this.opsContext, this.agentRuns)
  readonly delegations = new ChatServiceDelegationBridge(this.opsContext)
  readonly groups = groupOps.createChatGroupFacade((work) => {
    const ctx = this.opsContext()
    return ctx ? work(ctx) : Promise.resolve(CHAT_OFF_RESULT)
  }, groupOps)

  constructor(private readonly ports: ChatServicePorts) {
    this.cb = {
      isCurrent: (s) => this.session === s,
      emit: (ids, pushedMessages) => this.emit(ids, pushedMessages),
      teardownIfCurrent: (s) => {
        if (this.session === s) {
          this.teardownSession()
          this.emit([])
        }
      },
      onAccountDeleted: ports.onAccountDeleted,
      onCollaborationChanged: ports.onCollaborationChanged,
      onContactRemarkUpdated: ports.onContactRemarkUpdated,
      onJoinRequestsChanged: ports.onJoinRequestsChanged,
      onConversationsSynced: (touchedIds, opts) => {
        this.agentRuns.reconcileStore(touchedIds, opts)
        if (opts?.isBootstrap) {
          void this.runControl.connected()
        }
      },
      onConversationOpened: (conversationId) => this.runControl.opened(conversationId),
      ...this.agentRuns.callbacks(),
      onRealtimeConnected: (deviceId) => {
        this.agentRuns.dispatchRealtimeConnected(deviceId)
        void this.runControl.connected()
      },
      ...this.delegations.callbacks()
    }
  }

  snapshot(): ChatSnapshot {
    const s = this.session
    return chatSessionSnapshot(
      s,
      this.ports,
      this.agentRuns,
      this.revision,
      this.delegations.discussion.signoffRevision
    )
  }

  async snapshotAsync(): Promise<ChatSnapshot> {
    await this.session?.store.ready().catch(() => undefined)
    return this.snapshot()
  }

  accountChanged(): void {
    const raw = this.closed ? null : this.ports.account()
    const nextAccount = raw ? AccountIdSchema.parse(raw) : null
    if (nextAccount === (this.session?.accountId ?? null)) {
      return
    }
    this.teardownSession()
    if (nextAccount) {
      this.startSession(nextAccount)
    }
    this.emit([])
  }

  close(): void {
    this.closed = true
    this.teardownSession()
    this.emit([])
  }

  notifyBotRegistrationChanged = (...ids: ConversationId[]): void => this.emit(ids)

  async refreshBotDirectory(expectedAccountId: AccountId, manual: boolean): Promise<boolean> {
    const session = this.session
    if (!session || session.accountId !== expectedAccountId || !this.ports.refreshBotDirectory) {
      return false
    }
    await this.ports.refreshBotDirectory(manual)
    return this.session === session
  }

  async rebindBots(expectedAccountId: AccountId, replaceUnreadableKey: boolean): Promise<boolean> {
    const session = this.session
    if (!session || session.accountId !== expectedAccountId || !this.ports.rebindBots) {
      return false
    }
    return (await this.ports.rebindBots(replaceUnreadableKey)) && this.session === session
  }

  async syncNow(): Promise<void> {
    const s = this.session
    if (s) {
      await enqueueChatSyncWork(s, this.cb, () =>
        runChatSyncCycle(s, this.ports.client, s.withAuth, this.cb, false)
      )
    }
  }

  open(peerAccountId: AccountId): Promise<ChatResult<DirectConversationView>> {
    return this.withSession((session) =>
      openDirectConversationOp({ session, client: this.ports.client, cb: this.cb }, peerAccountId)
    )
  }

  history(
    conversationId: ConversationId,
    options: { beforeSequence?: number | null; limit?: number } = {}
  ): Promise<ChatResult<ChatHistoryPage>> {
    return this.withSession<ChatHistoryPage>((s) =>
      loadHistoryPageLocalFirst(
        { session: s, client: this.ports.client, withAuth: s.withAuth, cb: this.cb },
        conversationId,
        options,
        () => s.store.readHistoryPage(conversationId, options)
      )
    )
  }

  send(args: {
    expectedAccountId?: AccountId
    conversationId: ConversationId
    clientId: ClientMessageId
    text: string
    mentions?: readonly MessageMentionView[]
    metadata?: Record<string, unknown>
  }): Promise<ChatResult<MessageView>> {
    if (!args.text.trim() && !hasMessageAttachments(args.metadata)) {
      return Promise.resolve({ ok: false, error: { kind: 'refused', reason: 'empty' } })
    }
    const { expectedAccountId } = args
    return this.withSession(async (s) => {
      await s.store.ready()
      if (this.session !== s || (expectedAccountId && expectedAccountId !== s.accountId)) {
        return CHAT_OFF_RESULT
      }
      if (!s.store.hasConversation(args.conversationId)) {
        return { ok: false, error: { kind: 'not-found' } }
      }
      if (s.store.getGroupView(args.conversationId)?.closedAt) {
        return { ok: false, error: { kind: 'refused', reason: 'closed' } }
      }
      const { conversationId, clientId, text: body, mentions, metadata } = args
      const value = await s.outbox.enqueue({ conversationId, clientId, body, mentions, metadata })
      return { ok: true, value }
    })
  }

  private async withSession<T>(
    work: (s: ActiveChatSession) => Promise<ChatResult<T>>
  ): Promise<ChatResult<T>> {
    const s = this.session
    if (!s) {
      return CHAT_OFF_RESULT
    }
    const res = await work(s)
    return this.session === s ? res : CHAT_OFF_RESULT
  }

  retry({ clientId, withoutBotIds }: RetryMessageArgs): Promise<ChatResult<MessageView>> {
    return this.withSession(async (s) => {
      const view = await s.outbox.retry(clientId, withoutBotIds)
      return view ? { ok: true, value: view } : { ok: false, error: { kind: 'not-found' } }
    })
  }

  discard(clientId: ClientMessageId): Promise<ChatResult<void>> {
    return this.withSession(async (s) =>
      (await s.outbox.discard(clientId))
        ? { ok: true, value: undefined }
        : { ok: false, error: { kind: 'not-found' } }
    )
  }

  editMessage(args: EditMessageArgs): Promise<ChatResult<void>> {
    return this.changeMessage(args)
  }

  deleteMessage(args: MessageTarget): Promise<ChatResult<void>> {
    return this.changeMessage(args)
  }

  private changeMessage(args: EditMessageArgs | MessageTarget): Promise<ChatResult<void>> {
    return this.withSession((session) =>
      changeMessageOp({ session, client: this.ports.client, cb: this.cb }, args)
    )
  }

  markRead(conversationId: ConversationId, sequence: number): Promise<ChatResult<void>> {
    return this.withSession(async (s) => {
      const read = await s.store.advanceLocalReadSequence(conversationId, sequence)
      if (read.moved && this.session === s) {
        this.emit([conversationId])
      }
      const ctx = read.clearedMark ? this.opsContext() : null
      if (ctx?.session === s) {
        void clearMarkedUnreadOp(ctx, conversationId)
      }
      s.receipts.flush()
      return { ok: true, value: undefined }
    })
  }

  private startSession(accountId: AccountId): void {
    const session = createActiveChatSession(accountId, this.ports, this.cb)
    this.session = session
    void enqueueChatSyncWork(session, this.cb, async () => {
      await session.store.ready()
      if (this.session !== session || session.stopped) {
        return
      }
      emitHydratedFromStoreIfNeeded(session, this.cb)
      session.receipts.flush()
      session.outbox.drain()
      await runChatSyncCycle(session, this.ports.client, session.withAuth, this.cb, false)
    })
      .catch((error: unknown) => {
        session.pollFailures += Number(this.session === session && !session.stopped)
        console.warn('[people-chat] startup sync failed:', error)
      })
      .finally(() => scheduleChatSessionPollIfNeeded(session, this.ports, this.cb))
  }

  private teardownSession(): void {
    const s = this.session
    if (!s) {
      return
    }
    s.stopped = true
    this.session = null
    this.agentRuns.clearActiveRuns()
    clearTimeout(s.pollTimer ?? undefined)
    s.pollTimer = null
    ;[s.realtime, s.outbox, s.receipts].forEach((part) => part.stop())
    void s.store.close()
  }

  private emit(touchedConversationIds: ConversationId[], pushedMessages?: MessageView[]): void {
    if (pushedMessages?.length) {
      this.agentRuns.observeDeliveredMessages(pushedMessages)
    }
    this.revision += 1
    if (this.session) {
      scheduleChatSessionPollIfNeeded(this.session, this.ports, this.cb)
    }
    const event: ChatChangedEvent = pushedMessages?.length
      ? { snapshot: this.snapshot(), touchedConversationIds, pushedMessages }
      : { snapshot: this.snapshot(), touchedConversationIds }
    this.ports.onChanged(event)
    this.conversationChanges.publish(touchedConversationIds)
  }
}
