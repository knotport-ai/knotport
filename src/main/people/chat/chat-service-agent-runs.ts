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
import type { ActiveChatSession } from './chat-session-runner'
import { AgentRunSilenceWatch } from './agent-run-silence-watch'
import {
  applyAgentRunSyncEvent,
  reconcileActiveAgentRuns,
  snapshotMapValues,
  snapshotProjectedActiveRuns,
  toLocalActiveRunView,
  toLocalEndedRunView
} from './chat-service-agent-run-events'
import { reconcileDeliveredBotReplies } from './chat-service-agent-run-reply-reconcile'

const MAX_ENDED_RUNS_PER_CONVERSATION = 16

export class ChatServiceAgentRunBridge {
  private readonly agentRunListeners = new Set<(event: ParsedChatSyncEvent) => void>()
  private readonly realtimeConnectListeners = new Set<(deviceId: string | null) => void>()
  private readonly activeRuns = new Map<ConversationId, Map<string, ActiveAgentRunView>>()
  private readonly endedRuns = new Map<ConversationId, Map<string, EndedAgentRunView>>()
  private readonly localRunIds = new Set<string>()
  private readonly botHostOnlineByKey = new Map<string, boolean>()
  private readonly silence = new AgentRunSilenceWatch((run) => this.settleSilentRun(run))

  constructor(
    private readonly getSession: () => ActiveChatSession | null,
    private readonly onActiveRunsChanged?: (
      conversationId: ConversationId,
      pushedMessages?: MessageView[]
    ) => void
  ) {}

  dispatchAgentRunEvent(event: ParsedChatSyncEvent): void {
    const touchedConversationId = this.applyActiveRunEvent(event)
    if (touchedConversationId) {
      this.onActiveRunsChanged?.(touchedConversationId)
    }
    this.agentRunListeners.forEach((listener) => listener(event))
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
    return snapshotProjectedActiveRuns(this.activeRuns, botMembersByConversation)
  }
  snapshotEndedRuns(): Partial<Record<ConversationId, EndedAgentRunView[]>> {
    return snapshotMapValues(this.endedRuns)
  }
  clearActiveRuns(): void {
    this.silence.clear()
    this.activeRuns.clear()
    this.endedRuns.clear()
    this.localRunIds.clear()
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
      activeRuns: this.activeRuns,
      localRunIds: this.localRunIds,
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
      return snapshotProjectedActiveRuns(this.activeRuns)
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
    return snapshotProjectedActiveRuns(this.activeRuns, map)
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
    const existing = this.activeRuns.get(snapshot.conversation_id)?.get(snapshot.run_id)
    this.localRunIds.add(snapshot.run_id)
    const convId = this.upsertRun(toLocalActiveRunView(snapshot, existing))
    this.onActiveRunsChanged?.(convId)
  }

  updateLocalActiveRun(
    runId: string,
    patch: { state?: 'working' | 'claimed'; stepLabel?: string | null; threadId?: string | null }
  ): void {
    for (const [convId, bucket] of this.activeRuns) {
      const existing = bucket.get(runId)
      if (!existing) {
        continue
      }
      this.upsertRun({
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
    const bucket = threadId ? this.activeRuns.get(conversationId) : undefined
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
    const convId = this.recordEndedRun(snapshot.conversation_id, toLocalEndedRunView(snapshot))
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
      (convId, entry) => this.recordEndedRun(convId, entry),
      this.endedRuns
    )
  }

  private upsertRun(run: ActiveAgentRunView): ConversationId {
    const bucket = this.activeRuns.get(run.conversationId) ?? new Map<string, ActiveAgentRunView>()
    this.activeRuns.set(run.conversationId, bucket)
    bucket.set(run.runId, run)
    this.silence.heard(run)
    return run.conversationId
  }

  /** Its host may come back and claim it again, so it reads as offline until news of it arrives. */
  private settleSilentRun({ conversationId, runId }: ActiveAgentRunView): void {
    const run = this.activeRuns.get(conversationId)?.get(runId)
    if (!run) {
      return
    }
    this.localRunIds.delete(runId)
    if (this.endedRuns.get(conversationId)?.has(runId)) {
      // A late heartbeat answer put back a run that had already ended.
      this.removeRun(conversationId, runId)
    } else {
      this.upsertRun({ ...run, state: 'offline', stepLabel: null })
    }
    this.onActiveRunsChanged?.(conversationId)
  }

  private removeRun(conversationId: ConversationId, runId: string): ConversationId | null {
    this.localRunIds.delete(runId)
    this.silence.stop(runId)
    const bucket = this.activeRuns.get(conversationId)
    if (!bucket || !bucket.delete(runId)) {
      return null
    }
    if (bucket.size === 0) {
      this.activeRuns.delete(conversationId)
    }
    return conversationId
  }

  private recordEndedRun(
    conversationId: ConversationId,
    entry: EndedAgentRunView
  ): ConversationId | null {
    const bucket = this.endedRuns.get(conversationId) ?? new Map<string, EndedAgentRunView>()
    this.endedRuns.set(conversationId, bucket)
    const previous = bucket.get(entry.runId)
    // Sync may confirm the reply after the POST response was lost.
    if (previous?.replyMessageId && !entry.replyMessageId) {
      return this.removeRun(conversationId, entry.runId)
    }
    if (previous?.triggerMessageId && !entry.triggerMessageId) {
      entry = { ...entry, triggerMessageId: previous.triggerMessageId }
    }
    if (previous?.replyPublishFailed && entry.outcome === 'failed') {
      entry = { ...entry, replyPublishFailed: true }
    }
    bucket.delete(entry.runId)
    bucket.set(entry.runId, entry)
    while (bucket.size > MAX_ENDED_RUNS_PER_CONVERSATION) {
      const oldestKey = bucket.keys().next().value
      if (oldestKey === undefined) {
        break
      }
      bucket.delete(oldestKey)
    }
    this.removeRun(conversationId, entry.runId)
    return conversationId
  }

  private applyActiveRunEvent(event: ParsedChatSyncEvent): ConversationId | null {
    return applyAgentRunSyncEvent(event, {
      getExisting: (conversationId, runId) => this.activeRuns.get(conversationId)?.get(runId),
      upsertRun: (run) => this.upsertRun(run),
      recordEndedRun: (conversationId, entry) => this.recordEndedRun(conversationId, entry)
    })
  }
}
