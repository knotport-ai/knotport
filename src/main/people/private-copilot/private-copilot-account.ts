// Account-isolated Group/People Private Copilot service.
// Watches opted-in chats without `@mention`, enforces strict dedupe, rate/concurrency/daily guardrails,
// immediate hard fences on leave/revoke/account-switch/pause/disable, and zero auto-posting.
import type { Bot } from '../../../shared/bot-types'
import type {
  ChatChangedEvent,
  ChatSnapshot,
  ConversationId,
  MessageView
} from '../../../shared/conversations/chat-view'
import { AccountIdSchema, type AccountId } from '../../../shared/conversations/people'
import {
  canonicalSourceMessageKey,
  type PrivateCopilotChangedEvent,
  type PrivateCopilotConversationSnapshot,
  type PrivateCopilotLimitState,
  type PrivateCopilotSnapshot
} from '../../../shared/conversations/private-copilot'
import {
  DEFAULT_BURST_DEBOUNCE_MS,
  PrivateCopilotBurstBuffer
} from './private-copilot-burst-buffer'
import type { PrivateCopilotEvaluator } from './private-copilot-evaluator'
import { PrivateCopilotFenceController } from './private-copilot-fences'
import {
  DEFAULT_PRIVATE_COPILOT_LIMITS,
  resolveActiveConversationMembership,
  type ActiveConversationMembership,
  type PrivateCopilotLimits
} from './private-copilot-guards'
import { PrivateCopilotStore, privateCopilotStoreFile, utcDayKey } from './private-copilot-store'
import type {
  PrivateCopilotDelegatePort,
  PrivateCopilotPrivateItemsPort
} from './private-copilot-task-actions'
export type PrivateCopilotServicePorts = {
  account: () => string | null
  profilePath: () => string
  prepareStore: (accountId: AccountId, path: string) => Promise<void> | void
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

export type ActiveAccountState = {
  accountId: AccountId
  accountEpoch: number
  store: PrivateCopilotStore
}

export abstract class PrivateCopilotAccount {
  private pending?: { accountId: AccountId; events: ChatChangedEvent[] }
  protected abstract flushBurst(conversationId: ConversationId, burst: readonly MessageView[]): void
  protected abstract considerIncomingMessage(
    current: ActiveAccountState,
    chatSnap: ChatSnapshot,
    message: MessageView
  ): void
  protected readonly limits: PrivateCopilotLimits
  protected readonly now: () => number
  protected readonly fences = new PrivateCopilotFenceController()
  protected readonly bursts: PrivateCopilotBurstBuffer
  protected state: ActiveAccountState | null = null
  private revision = 0
  protected closed = false

  constructor(protected readonly ports: PrivateCopilotServicePorts) {
    this.limits = { ...DEFAULT_PRIVATE_COPILOT_LIMITS, ...ports.limits }
    this.now = ports.now ?? Date.now
    this.bursts = new PrivateCopilotBurstBuffer<MessageView>(
      ports.burstDebounceMs ?? DEFAULT_BURST_DEBOUNCE_MS,
      (conversationId, messages) => this.flushBurst(conversationId, messages),
      canonicalSourceMessageKey
    )
    this.accountChanged()
  }

  accountChanged(): void {
    const raw = this.closed ? null : this.ports.account()
    const nextAccount = raw ? AccountIdSchema.parse(raw) : null
    if (nextAccount === (this.pending?.accountId ?? this.state?.accountId ?? null)) {
      return
    }
    this.teardownActiveAccount()
    if (nextAccount) {
      const path = privateCopilotStoreFile(this.ports.profilePath(), nextAccount)
      const pending = { accountId: nextAccount, events: new Array<ChatChangedEvent>() }
      this.pending = pending
      const activate = () => {
        if (this.pending !== pending || this.closed || this.ports.account() !== nextAccount) {
          return
        }
        this.state = {
          accountId: nextAccount,
          accountEpoch: this.fences.accountEpoch,
          store: PrivateCopilotStore.open(path)
        }
        this.pending = undefined
        for (const event of pending.events) {
          this.handleChatEvent(event)
        }
        this.emit([])
      }
      const ready = this.ports.prepareStore(nextAccount, path)
      if (!ready) {
        activate()
        return
      }
      void ready.then(activate).catch(() => {
        if (this.pending === pending) {
          this.pending = undefined
          console.warn('[private-copilot] Failed to prepare the account database')
        }
      })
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
    if (
      this.pending &&
      event.snapshot.status === 'ready' &&
      event.snapshot.accountId === this.pending.accountId
    ) {
      this.pending.events.push(event)
      return
    }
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
      if (
        config.enabled &&
        !this.isActiveMember(event.snapshot, current.accountId, config.conversationId)
      ) {
        this.revokeConversationAccess(current, config.conversationId)
        fencedIds.push(config.conversationId)
      }
    }
    for (const message of event.pushedMessages ?? []) {
      if (!message.editedAt) {
        this.considerIncomingMessage(current, event.snapshot, message)
      }
    }
    if (fencedIds.length > 0) {
      this.emit(fencedIds)
    }
  }

  protected revokeConversationAccess(
    current: ActiveAccountState,
    conversationId: ConversationId
  ): void {
    this.bursts.clearConversation(conversationId)
    this.fences.fenceConversation(conversationId)
    const existing = current.store.getConfig(conversationId)
    if (existing?.enabled) {
      current.store.upsertConfig({
        ...existing,
        enabled: false,
        paused: false,
        updatedAtMs: this.now()
      })
    }
  }

  private teardownActiveAccount(): void {
    this.pending = undefined
    this.bursts.clearAll()
    this.fences.resetForAccountSwitch()
    this.state?.store.dispose()
    this.state = null
  }

  protected isWriteFenceValid(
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

  protected isActiveMember(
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

  protected setLimitState(conversationId: ConversationId, state: PrivateCopilotLimitState): void {
    if (this.fences.limitStates.get(conversationId) !== state) {
      this.fences.limitStates.set(conversationId, state)
      this.emit([conversationId])
    }
  }

  protected emit(touchedConversationIds: readonly ConversationId[]): void {
    this.revision += 1
    this.ports.onChanged?.({
      snapshot: this.snapshot(),
      touchedConversationIds: [...touchedConversationIds]
    })
  }
}
