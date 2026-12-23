// Agent-run event subscriptions, live active-run projection, and `group_bot_session_binding`
// facade for `ChatService`.
import type { AgentRunBotMemberLike } from '../../../shared/conversations/agent-run-state'
import type {
  ActiveAgentRunView,
  BotId,
  ConversationId,
  EndedAgentRunView,
  MessageView,
  ServerMessageId
} from '../../../shared/conversations/chat-view'
import type {
  AgentRunSnapshot,
  ClaimedAgentRunSnapshot,
  MessageSnapshot,
  ParsedChatSyncEvent
} from '../../../shared/conversations/chat-wire'
import type { ActiveAgentRunListEntry } from '../../../shared/conversations/agent-run-wire'
import type { ActiveChatSession } from './chat-session-runner'
import { AgentRunBook } from './agent-run-book'
import { toLocalActiveRunView, toLocalEndedRunView } from './agent-run-views'
import {
  applyAgentRunSyncEvent,
  reconcileActiveAgentRuns,
  snapshotMapValues,
  snapshotProjectedActiveRuns
} from './chat-service-agent-run-events'
import { reconcileDeliveredBotReplies } from './chat-service-agent-run-reply-reconcile'

export class ChatServiceAgentRunBridge {
  private readonly agentRunListeners = new Set<(event: ParsedChatSyncEvent) => void>()
  private readonly realtimeConnectListeners = new Set<(deviceId: string | null) => void>()
  private readonly book = new AgentRunBook((conversationId) =>
    this.onActiveRunsChanged?.(conversationId)
  )
  private readonly botHostOnlineByKey = new Map<string, boolean>()

  constructor(
    private readonly getSession: () => ActiveChatSession | null,
    private readonly onActiveRunsChanged?: (
      conversationId: ConversationId,
      pushedMessages?: MessageView[]
    ) => void,
    /** A run was heard of whose requester no event has named. */
    private readonly onRequesterUnknown?: (conversationId: ConversationId, runId: string) => void
  ) {}

  dispatchAgentRunEvent(event: ParsedChatSyncEvent): void {
    const touchedConversationId = this.applyActiveRunEvent(event)
    if (touchedConversationId) {
      this.onActiveRunsChanged?.(touchedConversationId)
    }
    this.agentRunListeners.forEach((listener) => listener(event))
    if (event.kind === 'agent_run.progress') {
      const { conversation_id: conversationId, run_id: runId } = event.progress
      const run = this.book.get(conversationId, runId)
      if (run && !run.requesterAccountId) {
        this.onRequesterUnknown?.(conversationId, runId)
      }
    }
  }

  changeMark(): number {
    return this.book.changeMark()
  }

  isActive(conversationId: ConversationId, runId: string): boolean {
    return this.book.activeRuns.get(conversationId)?.has(runId) ?? false
  }

  conversationsWithActiveRuns(): ConversationId[] {
    return [...this.book.activeRuns.keys()]
  }

  /** Takes the server's list of the conversation's open runs as they stood at `askedAt`. */
  replaceActiveRuns(
    conversationId: ConversationId,
    listed: readonly ActiveAgentRunListEntry[],
    askedAt: number
  ): void {
    if (this.book.replaceActiveRuns(conversationId, listed, askedAt)) {
      this.onActiveRunsChanged?.(conversationId)
    }
  }

  dispatchRealtimeConnected(deviceId: string | null): void {
    this.realtimeConnectListeners.forEach((listener) => listener(deviceId))
  }

  callbacks() {
    return {
      onAgentRunEvent: (event: ParsedChatSyncEvent) => this.dispatchAgentRunEvent(event),
      onRealtimeConnected: (deviceId: string | null) => this.dispatchRealtimeConnected(deviceId),
      onMessageSnapshotsObserved: (snapshots: readonly MessageSnapshot[]) =>
        this.observeDeliveredMessages(snapshots)
    }
  }

  snapshotActiveRuns(
    botMembersByConversation?: ReadonlyMap<ConversationId, readonly AgentRunBotMemberLike[]>
  ): Partial<Record<ConversationId, ActiveAgentRunView[]>> {
    return snapshotProjectedActiveRuns(this.book.activeRuns, botMembersByConversation)
  }
  snapshotEndedRuns(): Partial<Record<ConversationId, EndedAgentRunView[]>> {
    return snapshotMapValues(this.book.endedRuns)
  }
  clearActiveRuns(): void {
    this.book.clear()
    this.botHostOnlineByKey.clear()
  }

  reconcileConversations(
    conversations: Iterable<{
      id: ConversationId
      botMembers?: readonly AgentRunBotMemberLike[]
    }>,
    opts?: { isBootstrap?: boolean; isPresenceSync?: boolean }
  ): ConversationId[] {
    return reconcileActiveAgentRuns({
      activeRuns: this.book.activeRuns,
      localRunIds: this.book.localRunIds,
      botHostOnlineByKey: this.botHostOnlineByKey,
      conversations,
      ...opts
    })
  }

  reconcileStore(
    touchedConversationIds: readonly ConversationId[],
    opts?: { isBootstrap?: boolean; isPresenceSync?: boolean }
  ): ConversationId[] {
    const s = this.getSession()
    if (!s) {
      return []
    }
    const touchedSet = opts?.isBootstrap ? null : new Set(touchedConversationIds)
    const conversations = [
      ...Object.values(s.store.listConversationsByPeer()).filter(
        (c): c is NonNullable<typeof c> => c !== undefined && (!touchedSet || touchedSet.has(c.id))
      ),
      ...s.store.listGroups().filter((g) => !touchedSet || touchedSet.has(g.id))
    ]
    return this.reconcileConversations(conversations, opts)
  }

  snapshotActiveRunsForSession(): Partial<Record<ConversationId, ActiveAgentRunView[]>> {
    const s = this.getSession()
    if (!s) {
      return snapshotProjectedActiveRuns(this.book.activeRuns)
    }
    const map = new Map<ConversationId, readonly AgentRunBotMemberLike[]>()
    for (const conv of Object.values(s.store.listConversationsByPeer())) {
      if (conv?.botMembers) {
        map.set(conv.id, conv.botMembers)
      }
    }
    for (const group of s.store.listGroups()) {
      map.set(group.id, group.botMembers)
    }
    return snapshotProjectedActiveRuns(this.book.activeRuns, map)
  }
  currentDeviceId(): string | null {
    return this.getSession()?.deviceId ?? null
  }
  onAgentRunEvent(listener: (event: ParsedChatSyncEvent) => void): () => void {
    this.agentRunListeners.add(listener)
    return () => this.agentRunListeners.delete(listener)
  }
  onRealtimeConnected(listener: (deviceId: string | null) => void): () => void {
    this.realtimeConnectListeners.add(listener)
    return () => this.realtimeConnectListeners.delete(listener)
  }

  upsertLocalActiveRun(snapshot: ClaimedAgentRunSnapshot): void {
    if (!snapshot.conversation_id || !snapshot.run_id || !snapshot.bot_id) {
      return
    }
    const existing = this.book.activeRuns.get(snapshot.conversation_id)?.get(snapshot.run_id)
    this.book.localRunIds.add(snapshot.run_id)
    const convId = this.book.upsertRun(toLocalActiveRunView(snapshot, existing))
    this.onActiveRunsChanged?.(convId)
  }

  updateLocalActiveRun(
    runId: string,
    patch: { state?: 'working' | 'claimed'; stepLabel?: string | null; threadId?: string | null }
  ): void {
    for (const [convId, bucket] of this.book.activeRuns) {
      const existing = bucket.get(runId)
      if (!existing) {
        continue
      }
      this.book.upsertRun({
        ...existing,
        state: patch.state ?? existing.state,
        stepLabel: patch.stepLabel !== undefined ? patch.stepLabel : existing.stepLabel,
        threadId: patch.threadId !== undefined ? patch.threadId : (existing.threadId ?? null)
      })
      this.onActiveRunsChanged?.(convId)
      return
    }
  }

  setLocalActiveRunThreadForTrigger(
    conversationId: ConversationId,
    triggerMessageId: ServerMessageId,
    threadId: string | null
  ): void {
    const bucket = threadId ? this.book.activeRuns.get(conversationId) : undefined
    if (!bucket || !threadId) {
      return
    }
    let changed = false
    for (const [runId, existing] of bucket) {
      if (existing.triggerMessageId === triggerMessageId && existing.threadId !== threadId) {
        bucket.set(runId, { ...existing, threadId })
        changed = true
      }
    }
    if (changed) {
      this.onActiveRunsChanged?.(conversationId)
    }
  }

  recordLocalRunEnded(snapshot: AgentRunSnapshot): void {
    if (!snapshot?.conversation_id || !snapshot.run_id || !snapshot.bot_id) {
      return
    }
    const convId = this.book.recordEndedRun(snapshot.conversation_id, toLocalEndedRunView(snapshot))
    if (convId) {
      this.onActiveRunsChanged?.(convId)
    }
  }

  async recordBotReplyMessage(snapshot: MessageSnapshot): Promise<MessageView | null> {
    const s = this.getSession()
    if (!s) {
      return null
    }
    await s.store.ready()
    if (this.getSession() !== s) {
      return null
    }
    const view = await s.store.acknowledgeSentMessage(snapshot)
    if (this.getSession() === s && view) {
      this.onActiveRunsChanged?.(snapshot.conversation_id, [view])
      return view
    }
    return null
  }

  getBotSessionBinding(conversationId: ConversationId, botId: BotId): Promise<string | null> {
    const s = this.getSession()
    return s ? s.store.getBotSessionBinding(conversationId, botId) : Promise.resolve(null)
  }

  async setBotSessionBinding(
    conversationId: ConversationId,
    botId: BotId,
    sessionId: string
  ): Promise<void> {
    const s = this.getSession()
    if (!s) {
      return
    }
    await s.store.setBotSessionBinding(conversationId, botId, sessionId)
    if (this.getSession() === s) {
      this.onActiveRunsChanged?.(conversationId)
    }
  }

  observeDeliveredMessages(items: readonly (MessageView | MessageSnapshot)[]): void {
    reconcileDeliveredBotReplies(
      items,
      (convId, entry) => this.book.recordEndedRun(convId, entry),
      this.book.endedRuns
    )
  }

  private applyActiveRunEvent(event: ParsedChatSyncEvent): ConversationId | null {
    return applyAgentRunSyncEvent(event, {
      getExisting: (conversationId, runId) => this.book.get(conversationId, runId),
      upsertRun: (run) => this.book.upsertRun(run),
      recordEndedRun: (conversationId, entry) => this.book.recordEndedRun(conversationId, entry)
    })
  }
}
