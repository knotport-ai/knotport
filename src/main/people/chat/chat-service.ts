// Direct 1:1 and unified group messaging service for the signed-in Knotport account.
import { randomUUID } from 'node:crypto'
import { hasMessageAttachments } from '../../../shared/conversations/chat-attachments'
import { AccountIdSchema, type AccountId } from '../../../shared/conversations/people'
import type {
  ChatChangedEvent,
  ChatHistoryPage,
  ChatResult,
  ChatSnapshot,
  ClientMessageId,
  ConversationId,
  DirectConversationView,
  MessageMentionView,
  MessageView,
  ServerMessageId
} from '../../../shared/conversations/chat-view'
import { shared } from '../people-run'
import * as groupOps from './chat-group-service-ops'
import { ChatServiceDelegationBridge } from './chat-delegation-service-ops'
import { loadHistoryPageLocalFirst } from './chat-local-first-ops'
import { ChatServiceAgentRunBridge } from './chat-service-agent-runs'
import { scheduleChatSessionPollIfNeeded } from './chat-session-poll'
import {
  callChatApi,
  CHAT_OFF_RESULT,
  CHAT_POLL_MS,
  createActiveChatSession,
  emitHydratedFromStoreIfNeeded,
  enqueueChatSyncWork,
  type ActiveChatSession,
  type ChatSessionRunnerCallbacks,
  type ChatSessionRunnerPorts
} from './chat-session-runner'
import { runChatSyncCycle } from './chat-session-sync'
import { projectDeletedMessageView } from './chat-store-projectors'

export { CHAT_POLL_MS }

export type ChatServicePorts = ChatSessionRunnerPorts & {
  account: () => string | null
  onChanged: (event: ChatChangedEvent) => void
  onCollaborationChanged?: (accountId: string, collections: unknown) => void
  onAccountDeleted?: () => void
  refreshBotDirectory?: (manual: boolean) => Promise<void>
  botDirectory?: () => Extract<ChatSnapshot, { status: 'ready' }>['botDirectory']
}

export class ChatService {
  private session: ActiveChatSession | null = null
  private closed = false
  private revision = 0
  private readonly cb: ChatSessionRunnerCallbacks
  readonly agentRuns = new ChatServiceAgentRunBridge(
    () => this.session,
    (conversationId, pushedMessages) => this.emit([conversationId], pushedMessages)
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
      onConversationsSynced: (touchedIds, opts) => {
        this.agentRuns.reconcileStore(touchedIds, opts)
      },
      ...this.agentRuns.callbacks(),
      ...this.delegations.callbacks()
    }
  }

  snapshot(): ChatSnapshot {
    const s = this.session
    return s
      ? {
          status: 'ready',
          accountId: s.accountId,
          reachable: s.reachable,
          realtimeConnected: s.realtimeConnected,
          botDirectory: this.ports.botDirectory?.(),
          conversationsByPeer: s.store.listConversationsByPeer(),
          groups: s.store.listGroups(),
          botSessionIdsByConversation: s.store.listBotSessionIdsByConversation(),
          activeAgentRunsByConversation: this.agentRuns.snapshotActiveRunsForSession(),
          recentlyEndedAgentRunsByConversation: this.agentRuns.snapshotEndedRuns(),
          revision: this.revision
        }
      : { status: 'off' }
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

  async syncNow(): Promise<void> {
    const s = this.session
    if (s) {
      await enqueueChatSyncWork(s, this.cb, () =>
        runChatSyncCycle(s, this.ports.client, s.withAuth, this.cb, false)
      )
    }
  }

  async open(peerAccountId: AccountId): Promise<ChatResult<DirectConversationView>> {
    return this.withSession<DirectConversationView>(async (s) => {
      await s.store.ready()
      if (this.session !== s) {
        return CHAT_OFF_RESULT
      }
      const existing = s.store.getConversationByPeer(peerAccountId)
      if (existing) {
        return { ok: true, value: existing }
      }
      const opId = randomUUID()
      return shared(s.opens, peerAccountId, async () => {
        const opened = await callChatApi(s, s.withAuth, this.cb, (auth) =>
          this.ports.client.openDirectConversation(auth, { clientOperationId: opId, peerAccountId })
        )
        if (this.session !== s) {
          return CHAT_OFF_RESULT
        }
        if (!opened.ok) {
          return opened
        }
        const view = await s.store.upsertConversation(opened.value)
        if (this.session !== s) {
          return CHAT_OFF_RESULT
        }
        if (!view) {
          return { ok: false, error: { kind: 'not-found' } }
        }
        this.emit([view.id])
        s.receipts.flush()
        return { ok: true, value: view }
      })
    })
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

  retry(clientId: ClientMessageId): Promise<ChatResult<MessageView>> {
    return this.withSession(async (s) => {
      const view = await s.outbox.retry(clientId)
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

  /** Deletes for everyone, then drops the local copy; other devices get the tombstone by sync. */
  deleteMessage(args: {
    conversationId: ConversationId
    messageId: ServerMessageId
  }): Promise<ChatResult<void>> {
    return this.withSession(async (s) => {
      const res = await callChatApi(s, s.withAuth, this.cb, (auth) =>
        this.ports.client.deleteMessage(auth, args)
      )
      if (!res.ok || this.session !== s) {
        return res.ok ? CHAT_OFF_RESULT : res
      }
      await s.store.acknowledgeSentMessage(res.value)
      this.emit([args.conversationId], [projectDeletedMessageView(res.value)])
      return { ok: true, value: undefined }
    })
  }

  markRead(conversationId: ConversationId, sequence: number): Promise<ChatResult<void>> {
    return this.withSession(async (s) => {
      const moved = (await s.store.advanceLocalReadSequence(conversationId, sequence)).moved
      if (moved && this.session === s) {
        this.emit([conversationId])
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
    this.revision += 1
    if (this.session) {
      scheduleChatSessionPollIfNeeded(this.session, this.ports, this.cb)
    }
    const event: ChatChangedEvent = pushedMessages?.length
      ? { snapshot: this.snapshot(), touchedConversationIds, pushedMessages }
      : { snapshot: this.snapshot(), touchedConversationIds }
    this.ports.onChanged(event)
  }
}
