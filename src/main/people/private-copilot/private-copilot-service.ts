// Account-isolated Group/People Private Copilot service.
// Watches opted-in chats without `@mention`, enforces strict dedupe, rate/concurrency/daily guardrails,
// immediate hard fences on leave/revoke/account-switch/pause/disable, and zero auto-posting.
import { randomUUID } from 'node:crypto'
import type { Bot } from '../../../shared/bot-types'
import type {
  BotId,
  ChatChangedEvent,
  ChatSnapshot,
  ConversationId,
  MessageView
} from '../../../shared/conversations/chat-view'
import { AccountIdSchema, type AccountId } from '../../../shared/conversations/people'
import {
  canonicalSourceMessageKey,
  defaultPrivateCopilotConfig,
  type PrivateCopilotChangedEvent,
  type PrivateCopilotConversationConfig,
  type PrivateCopilotConversationSnapshot,
  type PrivateCopilotLimitState,
  type PrivateCopilotSnapshot,
  type PrivateCopilotTask
} from '../../../shared/conversations/private-copilot'
import {
  DEFAULT_BURST_DEBOUNCE_MS,
  PrivateCopilotBurstBuffer
} from './private-copilot-burst-buffer'
import { executePrivateCopilotEvaluation } from './private-copilot-evaluation-runner'
import {
  shouldEvaluateIncomingMessage,
  type PrivateCopilotEvaluator,
  type PrivateCopilotTriggerKind
} from './private-copilot-evaluator'
import { PrivateCopilotFenceController } from './private-copilot-fences'
import {
  DEFAULT_PRIVATE_COPILOT_LIMITS,
  isMessageAfterOptInWatermark,
  resolveActiveConversationMembership,
  type ActiveConversationMembership,
  type PrivateCopilotLimits
} from './private-copilot-guards'
import { PrivateCopilotStore, privateCopilotStoreFile, utcDayKey } from './private-copilot-store'
import {
  cancelPrivateTaskAction,
  delegatePrivateTaskAction,
  savePrivateTaskAction,
  type PrivateCopilotActionContext,
  type PrivateCopilotDelegatePort,
  type PrivateCopilotMutationResult,
  type PrivateCopilotPrivateItemsPort
} from './private-copilot-task-actions'

export type {
  PrivateCopilotDelegatePort,
  PrivateCopilotMutationResult,
  PrivateCopilotPrivateItemsPort
} from './private-copilot-task-actions'

export type PrivateCopilotServicePorts = {
  account: () => string | null
  profilePath: () => string
  chatSnapshot: () => ChatSnapshot
  listLocalBots: () => readonly Bot[]
  evaluator: PrivateCopilotEvaluator
  privateItems: PrivateCopilotPrivateItemsPort
  delegatePort: PrivateCopilotDelegatePort
  readRecentMessages?: (
    conversationId: ConversationId
  ) => Promise<readonly { senderName: string; body: string; createdAt: string }[]>
  readConversationMemory?: (
    accountId: AccountId,
    conversationId: ConversationId,
    kind: 'group' | 'direct'
  ) => Promise<string | null>
  readOwnerMemory?: () => Promise<string | null>
  resolveContactName?: (accountId: AccountId) => string | null
  onChanged?: (event: PrivateCopilotChangedEvent) => void
  limits?: Partial<PrivateCopilotLimits>
  burstDebounceMs?: number
  now?: () => number
}

type ActiveAccountState = {
  accountId: AccountId
  accountEpoch: number
  store: PrivateCopilotStore
}

export class GroupPrivateCopilotService {
  private readonly limits: PrivateCopilotLimits
  private readonly now: () => number
  private readonly fences = new PrivateCopilotFenceController()
  private readonly bursts: PrivateCopilotBurstBuffer
  private state: ActiveAccountState | null = null
  private revision = 0
  private closed = false

  constructor(private readonly ports: PrivateCopilotServicePorts) {
    this.limits = { ...DEFAULT_PRIVATE_COPILOT_LIMITS, ...ports.limits }
    this.now = ports.now ?? Date.now
    this.bursts = new PrivateCopilotBurstBuffer(
      ports.burstDebounceMs ?? DEFAULT_BURST_DEBOUNCE_MS,
      (conversationId, messages) => this.flushBurst(conversationId, messages)
    )
    this.accountChanged()
  }

  accountChanged(): void {
    const raw = this.closed ? null : this.ports.account()
    const nextAccount = raw ? AccountIdSchema.parse(raw) : null
    if (nextAccount === (this.state?.accountId ?? null)) {
      return
    }
    this.teardownActiveAccount()
    if (nextAccount) {
      this.state = {
        accountId: nextAccount,
        accountEpoch: this.fences.accountEpoch,
        store: PrivateCopilotStore.open(privateCopilotStoreFile(this.ports.profilePath(), nextAccount))
      }
    }
    this.emit([])
  }

  close(): void {
    if (this.closed) {
      return
    }
    this.closed = true
    this.teardownActiveAccount()
    this.emit([])
  }

  snapshot(): PrivateCopilotSnapshot {
    const current = this.state
    if (!current) {
      return { status: 'off' }
    }
    const dayKey = utcDayKey(this.now())
    const conversations: Record<string, PrivateCopilotConversationSnapshot> = {}
    const knownIds = new Set<ConversationId>(current.store.listKnownConversationIds())
    const chatSnap = this.ports.chatSnapshot()
    if (chatSnap.status === 'ready' && chatSnap.accountId === current.accountId) {
      for (const group of chatSnap.groups ?? []) {
        knownIds.add(group.id)
      }
      for (const direct of Object.values(chatSnap.conversationsByPeer)) {
        if (direct) {
          knownIds.add(direct.id)
        }
      }
    }
    for (const conversationId of knownIds) {
      if (this.isActiveMember(chatSnap, current.accountId, conversationId)) {
        conversations[conversationId] = this.fences.buildConversationSnapshot({
          accountId: current.accountId,
          store: current.store,
          conversationId,
          dayKey,
          limits: this.limits
        })
      }
    }
    return { status: 'ready', accountId: current.accountId, conversations, revision: this.revision }
  }

  handleChatEvent(event: ChatChangedEvent): void {
    const current = this.state
    if (!current) {
      return
    }
    if (event.snapshot.status !== 'ready' || event.snapshot.accountId !== current.accountId) {
      this.accountChanged()
      return
    }
    const fencedIds: ConversationId[] = []
    for (const config of current.store.listConfigs()) {
      if (config.enabled && !this.isActiveMember(event.snapshot, current.accountId, config.conversationId)) {
        this.revokeConversationAccess(current, config.conversationId)
        fencedIds.push(config.conversationId)
      }
    }
    for (const message of event.pushedMessages ?? []) {
      this.considerIncomingMessage(current, event.snapshot, message)
    }
    if (fencedIds.length > 0) {
      this.emit(fencedIds)
    }
  }

  setConfig(args: {
    expectedAccountId?: AccountId
    conversationId: ConversationId
    enabled?: boolean
    paused?: boolean
    preferredBotId?: BotId | null
  }): PrivateCopilotMutationResult<{ config: PrivateCopilotConversationConfig }> {
    const access = this.requireActiveConversation(args.conversationId, args.expectedAccountId)
    if (!access.ok) {
      return access
    }
    const { current, membership } = access
    const existing =
      current.store.getConfig(args.conversationId) ?? defaultPrivateCopilotConfig(args.conversationId)
    const nextEnabled = args.enabled ?? existing.enabled
    const nextPaused = nextEnabled ? (args.paused ?? existing.paused) : false
    const turningOn = !existing.enabled && nextEnabled
    const nowMs = this.now()
    const nextConfig: PrivateCopilotConversationConfig = {
      conversationId: args.conversationId,
      enabled: nextEnabled,
      paused: nextPaused,
      preferredBotId: args.preferredBotId !== undefined ? args.preferredBotId : existing.preferredBotId,
      enabledAtSequence: turningOn ? membership.latestSequence : existing.enabledAtSequence,
      enabledAtMs: turningOn ? nowMs : existing.enabledAtMs,
      updatedAtMs: nowMs
    }
    if ((existing.enabled && !nextEnabled) || (!existing.paused && nextPaused)) {
      this.bursts.clearConversation(args.conversationId)
      this.fences.fenceConversation(args.conversationId)
    }
    if (turningOn || (existing.paused && !nextPaused)) {
      this.fences.limitStates.delete(args.conversationId)
    }
    current.store.upsertConfig(nextConfig)
    this.emit([args.conversationId])
    return { ok: true, config: nextConfig }
  }

  dismissSuggestion(args: {
    expectedAccountId?: AccountId
    conversationId: ConversationId
    suggestionId: string
  }): PrivateCopilotMutationResult<{ dismissed: boolean }> {
    const access = this.requireActiveConversation(args.conversationId, args.expectedAccountId)
    if (!access.ok) {
      return access
    }
    const updated = access.current.store.updateSuggestionStatus(
      args.conversationId,
      args.suggestionId,
      'dismissed',
      this.now()
    )
    if (updated) {
      this.emit([args.conversationId])
    }
    return { ok: true, dismissed: updated }
  }

  dismissAllSuggestions(args: {
    expectedAccountId?: AccountId
    conversationId: ConversationId
  }): PrivateCopilotMutationResult<{ dismissedCount: number }> {
    const access = this.requireActiveConversation(args.conversationId, args.expectedAccountId)
    if (!access.ok) {
      return access
    }
    const dismissedCount = access.current.store.dismissAllPendingSuggestions(
      args.conversationId,
      this.now()
    )
    if (dismissedCount > 0) {
      this.emit([args.conversationId])
    }
    return { ok: true, dismissedCount }
  }

  async savePrivateTask(args: {
    expectedAccountId?: AccountId
    conversationId: ConversationId
    suggestionId: string
    title?: string
    scope?: string
    botId?: BotId
  }): Promise<PrivateCopilotMutationResult<{ task: PrivateCopilotTask }>> {
    const ctx = this.actionContext(args.conversationId, args.expectedAccountId)
    return ctx.ok ? savePrivateTaskAction(ctx.value, args) : ctx
  }

  async delegatePrivateTask(args: {
    expectedAccountId?: AccountId
    conversationId: ConversationId
    suggestionId: string
    targetBotId: BotId
    scope: string
    activeModel?: string | null
  }): Promise<PrivateCopilotMutationResult<{ task: PrivateCopilotTask }>> {
    const ctx = this.actionContext(args.conversationId, args.expectedAccountId)
    return ctx.ok ? delegatePrivateTaskAction(ctx.value, args) : ctx
  }

  async cancelPrivateTask(args: {
    expectedAccountId?: AccountId
    conversationId: ConversationId
    taskId: string
    reason?: string
  }): Promise<PrivateCopilotMutationResult<{ canceled: boolean }>> {
    const ctx = this.actionContext(args.conversationId, args.expectedAccountId)
    return ctx.ok ? cancelPrivateTaskAction(ctx.value, args) : ctx
  }

  markNotificationsRead(args: {
    expectedAccountId?: AccountId
    conversationId: ConversationId
  }): PrivateCopilotMutationResult<{ updated: boolean }> {
    const access = this.requireActiveConversation(args.conversationId, args.expectedAccountId)
    if (!access.ok) {
      return access
    }
    const updated = access.current.store.markNotificationsRead(args.conversationId, this.now())
    if (updated) {
      this.emit([args.conversationId])
    }
    return { ok: true, updated }
  }

  activeEvaluationCount(conversationId?: ConversationId): number {
    return conversationId
      ? this.fences.inFlightForConversation(conversationId)
      : this.fences.totalInFlight()
  }

  private actionContext(
    conversationId: ConversationId,
    expectedAccountId?: AccountId
  ): { ok: true; value: PrivateCopilotActionContext } | { ok: false; error: string } {
    const access = this.requireActiveConversation(conversationId, expectedAccountId)
    if (!access.ok) {
      return access
    }
    const { current, membership } = access
    const expectedConvEpoch = this.fences.conversationEpochOf(conversationId)
    return {
      ok: true,
      value: {
        accountId: current.accountId,
        store: current.store,
        membership,
        listLocalBots: this.ports.listLocalBots,
        privateItems: this.ports.privateItems,
        delegatePort: this.ports.delegatePort,
        isWriteFenceValid: () =>
          this.isWriteFenceValid(
            current.accountId,
            conversationId,
            current.accountEpoch,
            expectedConvEpoch,
            false
          ),
        now: this.now,
        emit: (id) => this.emit([id])
      }
    }
  }

  private considerIncomingMessage(
    current: ActiveAccountState,
    chatSnap: ChatSnapshot,
    message: MessageView
  ): void {
    const config = current.store.getConfig(message.conversationId)
    if (!config || !config.enabled || config.paused) {
      return
    }
    const membership = this.isActiveMember(chatSnap, current.accountId, message.conversationId)
    if (!membership) {
      this.revokeConversationAccess(current, message.conversationId)
      return
    }
    if (
      !isMessageAfterOptInWatermark(message, config.enabledAtSequence, config.enabledAtMs) ||
      !shouldEvaluateIncomingMessage(message)
    ) {
      return
    }
    this.bursts.enqueue(message.conversationId, message)
  }

  private flushBurst(conversationId: ConversationId, burst: readonly MessageView[]): void {
    const current = this.state
    if (!current || this.closed || burst.length === 0) {
      return
    }
    const config = current.store.getConfig(conversationId)
    if (!config || !config.enabled || config.paused) {
      return
    }
    const membership = this.isActiveMember(this.ports.chatSnapshot(), current.accountId, conversationId)
    if (!membership) {
      this.revokeConversationAccess(current, conversationId)
      return
    }
    const primary = burst.at(-1)!
    const triggerKind: PrivateCopilotTriggerKind =
      primary.senderId === current.accountId ? 'owner_commitment' : 'incoming'
    const nowMs = this.now()
    const dayKey = utcDayKey(nowMs)
    if (
      current.store.getDailySpend(dayKey, conversationId).evalCount >=
        this.limits.dailyMaxEvaluationsPerConversation ||
      current.store.getDailySpend(dayKey).evalCount >= this.limits.dailyMaxEvaluationsGlobal
    ) {
      this.setLimitState(conversationId, 'daily_limited')
      return
    }
    if (
      this.fences.totalInFlight() >= this.limits.maxConcurrentGlobal ||
      this.fences.inFlightForConversation(conversationId) >=
        this.limits.maxConcurrentPerConversation
    ) {
      this.setLimitState(conversationId, 'concurrency_limited')
      return
    }
    if (!this.fences.rateWindow.canAdmit(conversationId, nowMs, this.limits)) {
      this.setLimitState(conversationId, 'rate_limited')
      return
    }
    const sourceMessageKey = canonicalSourceMessageKey(primary)
    const primaryClaimed = current.store.claimMessage({
      conversationId,
      sourceMessageKey,
      serverId: primary.serverId,
      clientId: primary.clientId,
      serverSeq: primary.serverSeq,
      nowMs
    })
    if (!primaryClaimed) {
      return
    }
    for (const extra of burst) {
      if (extra !== primary) {
        const extraKey = canonicalSourceMessageKey(extra)
        if (
          current.store.claimMessage({
            conversationId,
            sourceMessageKey: extraKey,
            serverId: extra.serverId,
            clientId: extra.clientId,
            serverSeq: extra.serverSeq,
            nowMs
          })
        ) {
          current.store.markMessageOutcome(conversationId, extraKey, 'skipped')
        }
      }
    }
    this.fences.rateWindow.record(conversationId, nowMs)
    this.fences.limitStates.set(conversationId, 'ok')
    const abort = new AbortController()
    const evalId = randomUUID()
    const expectedAccountEpoch = current.accountEpoch
    const expectedConvEpoch = this.fences.conversationEpochOf(conversationId)
    this.fences.track({ id: evalId, conversationId, abort })
    this.emit([conversationId])
    void executePrivateCopilotEvaluation({
      accountId: current.accountId,
      store: current.store,
      membership,
      message: primary,
      burstMessages: burst,
      triggerKind,
      preferredBotId: config.preferredBotId,
      sourceMessageKey,
      signal: abort.signal,
      evaluator: this.ports.evaluator,
      readRecentMessages: this.ports.readRecentMessages,
      readConversationMemory: this.ports.readConversationMemory,
      readOwnerMemory: this.ports.readOwnerMemory,
      isStillValid: () =>
        !abort.signal.aborted &&
        this.isWriteFenceValid(
          current.accountId,
          conversationId,
          expectedAccountEpoch,
          expectedConvEpoch,
          true
        ),
      now: this.now
    }).finally(() => {
      this.fences.release(evalId)
      if (this.state === current && this.fences.accountEpoch === expectedAccountEpoch) {
        this.emit([conversationId])
      }
    })
  }

  private revokeConversationAccess(current: ActiveAccountState, conversationId: ConversationId): void {
    this.bursts.clearConversation(conversationId)
    this.fences.fenceConversation(conversationId)
    const existing = current.store.getConfig(conversationId)
    if (existing?.enabled) {
      current.store.upsertConfig({ ...existing, enabled: false, paused: false, updatedAtMs: this.now() })
    }
  }

  private teardownActiveAccount(): void {
    this.bursts.clearAll()
    this.fences.resetForAccountSwitch()
    this.state?.store.dispose()
    this.state = null
  }

  private isWriteFenceValid(
    accountId: AccountId,
    conversationId: ConversationId,
    expectedAccountEpoch: number,
    expectedConvEpoch: number,
    requireActiveOptIn: boolean
  ): boolean {
    if (
      this.closed ||
      !this.state ||
      this.state.accountId !== accountId ||
      this.fences.accountEpoch !== expectedAccountEpoch ||
      this.fences.conversationEpochOf(conversationId) !== expectedConvEpoch
    ) {
      return false
    }
    if (!this.isActiveMember(this.ports.chatSnapshot(), accountId, conversationId)) {
      return false
    }
    if (requireActiveOptIn) {
      const config = this.state.store.getConfig(conversationId)
      return Boolean(config?.enabled && !config.paused)
    }
    return true
  }

  private isActiveMember(
    chatSnap: ChatSnapshot,
    accountId: AccountId,
    conversationId: ConversationId
  ): ActiveConversationMembership | null {
    return resolveActiveConversationMembership(
      chatSnap,
      accountId,
      conversationId,
      this.ports.resolveContactName
    )
  }

  private requireActiveConversation(
    conversationId: ConversationId,
    expectedAccountId?: AccountId
  ):
    | { ok: true; current: ActiveAccountState; membership: ActiveConversationMembership }
    | { ok: false; error: string } {
    const current = this.state
    if (!current || (expectedAccountId && current.accountId !== expectedAccountId)) {
      return { ok: false, error: 'The signed-in account changed. Open the conversation again.' }
    }
    const membership = this.isActiveMember(this.ports.chatSnapshot(), current.accountId, conversationId)
    if (!membership) {
      this.revokeConversationAccess(current, conversationId)
      return { ok: false, error: 'This conversation is no longer available.' }
    }
    return { ok: true, current, membership }
  }

  private setLimitState(conversationId: ConversationId, state: PrivateCopilotLimitState): void {
    if (this.fences.limitStates.get(conversationId) !== state) {
      this.fences.limitStates.set(conversationId, state)
      this.emit([conversationId])
    }
  }

  private emit(touchedConversationIds: readonly ConversationId[]): void {
    this.revision += 1
    this.ports.onChanged?.({
      snapshot: this.snapshot(),
      touchedConversationIds: [...touchedConversationIds]
    })
  }
}
