// Types for `SharedGroupBotRunner` (Phase 5b desktop host runner).
import type { Bot, BotAgent } from '../../../shared/bot-types'
import type { ProviderFailoverCause } from '../../../shared/bots/provider-failover'
import type { BotConversationModelPolicy } from '../../../shared/bots/bot-model-chain'
import type { ResolveBotTurnFailoverFn } from '../bot-turn-failover'
import type {
  AgentRunSnapshot,
  ClaimedAgentRunSnapshot
} from '../../../shared/conversations/agent-run-wire'
import type {
  BotId,
  ClientMessageId,
  ConversationId,
  ServerMessageId
} from '../../../shared/conversations/chat-view'
import type { MessageThreadReference } from '../../../shared/conversations/message-thread'
import type { AccountId } from '../../../shared/conversations/people'
import type { WithSyncAuth } from '../../people/people-service'
import type { SyncAuth } from '../../people/people-sync-client'
import type { NonOwnerPolicyOptions, ResolvedTurnToolPolicy } from './non-owner-tool-policy'
import type { RunHeartbeatController, RunHeartbeatFn } from './shared-group-bot-heartbeat'
import type {
  SharedGroupBotItemsPort,
  SharedGroupItemConversationKind
} from './shared-group-bot-item-projector'
import type {
  ConversationMemoryScopeContext,
  DirectOwnerIntroduction,
  PermittedPeerBotSummary,
  SharedConversationHistoryEntry
} from './shared-group-bot-turn-prompt'
import type { StepEventInput } from './step-label-sanitizer'
import type { NonOwnerTrustStore } from './non-owner-trust-store'
import type { SharedBotPendingApprovalRegistry } from './shared-bot-pending-approvals'
import type { OwnerCommandVerifier } from '../../security/owner-command-verifier'

export type SharedConversationContextSnapshot = {
  conversationId: ConversationId
  kind: SharedGroupItemConversationKind
  title: string
  /** Peer account ID for 1:1 direct messages, used to key the per-contact scoped workspace. */
  scopeId?: string
  triggerText: string
  triggerSenderAccountId?: AccountId
  triggerThread?: MessageThreadReference | null
  recentMessages: readonly SharedConversationHistoryEntry[]
  /** Permitted peer Bots currently active in this conversation (`mentionable_by === 'members'` or same owner, excluding self). */
  peerBots?: readonly PermittedPeerBotSummary[]
}

/** A turn in a shared conversation moved to another agent; told to the owner alone, locally. */
export type BotProviderSwitchNotice = {
  botId: BotId
  fromAgent: BotAgent
  toAgent: BotAgent
  notice: string
  cause: ProviderFailoverCause
  conversationId: ConversationId
  conversationKind: SharedGroupItemConversationKind
  conversationTitle?: string
}

/** A turn that failed where the requester read only that no reply came; the owner is told why. */
export type BotTurnFailureNotice = {
  botId: BotId
  conversationId: ConversationId
  conversationKind?: SharedGroupItemConversationKind
  conversationTitle?: string
  error: unknown
}

export type BotTurnCallbacks = {
  onStepEvent: (event: StepEventInput) => void
  onNeedsOwnerApproval: (args: { question: string; context?: string }) => Promise<void>
  onWaiting: (args: { waitNote: string }) => Promise<void>
  onResumedWorking: () => Promise<void>
}

export type ExecuteBotTurnInput = {
  bot: Bot
  sessionId: string
  conversationId: ConversationId
  conversationKind: SharedGroupItemConversationKind
  conversationTitle?: string
  triggerMessageId?: string
  threadId?: string
  runId?: string
  /** Optional owner-local UI conversation scope key (e.g. Private Mode peerEndpointId). */
  approvalConversationId?: string
  prompt: string
  policy: ResolvedTurnToolPolicy
  /** True when the bot joined in passively without a direct owner `@mention` or direct DM trigger. */
  joinedIn?: boolean
  memoryScope?: ConversationMemoryScopeContext | null
  signal: AbortSignal
  callbacks: BotTurnCallbacks
}

export type SharedGroupBotRunnerApi = {
  listPendingAgentRuns: (
    auth: SyncAuth,
    args?: { deviceId?: string; limit?: number }
  ) => Promise<AgentRunSnapshot[]>
  claimAgentRun: (
    auth: SyncAuth,
    args: { runId: string; deviceId: string }
  ) => Promise<ClaimedAgentRunSnapshot>
  heartbeatAgentRun: RunHeartbeatFn
  completeAgentRun: (
    auth: SyncAuth,
    args: {
      runId: string
      leaseToken: string
      outcome: 'quiet' | 'failed'
      failureCode?: string | null
    }
  ) => Promise<AgentRunSnapshot>
  sendBotReply: (
    auth: SyncAuth,
    args: {
      conversationId: ConversationId
      clientMessageId: ClientMessageId
      senderBotId: BotId
      runId: string
      leaseToken: string
      body: string
      metadata: Record<string, unknown>
    }
  ) => Promise<unknown>
}

export type SharedGroupBotDelegationsPort = {
  accept: (args: { delegationId: string }) => Promise<unknown>
  complete: (args: { delegationId: string; summary?: string | null }) => Promise<unknown>
  decline: (args: { delegationId: string; reason?: string | null }) => Promise<unknown>
}

export type SharedGroupBotRunnerDeps = {
  listBots: () => readonly Bot[]
  getDeviceId: () => string | null
  withAuth: WithSyncAuth
  api: SharedGroupBotRunnerApi
  getSessionBinding: (conversationId: ConversationId, botId: BotId) => Promise<string | null>
  setSessionBinding: (
    conversationId: ConversationId,
    botId: BotId,
    sessionId: string
  ) => Promise<void>
  readConversationContext: (
    conversationId: ConversationId,
    triggerMessageId: ServerMessageId | null,
    selfBotId?: BotId
  ) => Promise<SharedConversationContextSnapshot>
  resolveDirectOwnerIntroduction?: (
    claimed: ClaimedAgentRunSnapshot,
    context: SharedConversationContextSnapshot
  ) => DirectOwnerIntroduction | null
  resolveConversationScope?: (args: {
    conversationId: ConversationId
    conversationKind: SharedGroupItemConversationKind
    scopeId?: string
    title?: string
  }) => Promise<ConversationMemoryScopeContext | null>
  executeTurn: (input: ExecuteBotTurnInput) => Promise<{ replyText: string }>
  /** Optional provider failover resolver for pre-flight checks and reactive switches on a failed turn. */
  resolveFailoverProvider?: ResolveBotTurnFailoverFn
  /** The owner's model policy for the bot in this conversation, kept on this computer only; absent
   *  or `inherit`, the bot's own primary and fallbacks. */
  resolveModelPolicy?: (botId: string, conversationId: string) => BotConversationModelPolicy | null
  /** Owner-local notice of a failover; never part of what the conversation's members receive. */
  onProviderSwitched?: (info: BotProviderSwitchNotice) => void
  /** Owner-local notice of a failed turn another requester saw only generically. */
  onTurnFailed?: (info: BotTurnFailureNotice) => void
  stopSession?: (sessionId: string) => Promise<void>
  botItems?: SharedGroupBotItemsPort
  /** Optional server delegation lifecycle port so claimed delegation runs settle cleanly. */
  delegations?: SharedGroupBotDelegationsPort
  enqueueOfflineBotReply?: (args: {
    conversationId: ConversationId
    clientMessageId: ClientMessageId
    senderBotId: BotId
    body: string
    metadata: Record<string, unknown>
  }) => Promise<void>
  /** Resolves a server-assigned trigger message ID to its local `client_message_id` for deduplication. */
  resolveTriggerClientMessageId?: (
    conversationId: ConversationId,
    serverMessageId: ServerMessageId
  ) => Promise<ClientMessageId | null>
  /** Optional local active-run status hooks for owner-initiated local-first turns. */
  localRunLifecycle?: {
    onStart: (run: {
      runId: string
      conversationId: ConversationId
      botId: BotId
      ownerAccountId: AccountId
      triggerMessageId: ServerMessageId
      threadId: string | null
    }) => void
    onStep: (runId: string, event: StepEventInput) => void
    onEnd: (run: {
      runId: string
      conversationId: ConversationId
      botId: BotId
      ownerAccountId: AccountId
      triggerMessageId: ServerMessageId
      outcome: 'completed' | 'quiet' | 'failed'
    }) => void
  }
  policyOptions?: (bot: Bot) => NonOwnerPolicyOptions
  /** Owner-local pre-execution trust store for external requesters per Bot. */
  trustStore?: NonOwnerTrustStore
  /** Owner-local pending approval registry (defaults to process singleton). */
  approvalRegistry?: SharedBotPendingApprovalRegistry
  /** Optional display name lookup for peer Bots (used in handoff approval cards). */
  resolveBotName?: (conversationId: ConversationId, botId: BotId) => string | null
  /** Optional local Tailnet-Lock Ed25519 verifier for signed remote owner agent runs. */
  ownerCommandVerifier?: OwnerCommandVerifier
  /** When true, fails closed on unsigned remote owner runs (default false during rollout). */
  requireSignedOwnerRuns?: boolean | (() => boolean)
  heartbeatIntervalMs?: number
  stepThrottleMs?: number
  now?: () => number
  onError?: (error: unknown) => void
}

export type OfflineOwnBotTurnInput = {
  conversationId: ConversationId
  conversationKind: SharedGroupItemConversationKind
  conversationTitle: string
  /** Peer account ID for 1:1 direct messages, used to key the per-contact scoped workspace. */
  scopeId?: string
  ownerAccountId: AccountId
  botId: BotId
  triggerClientMessageId: ClientMessageId
  triggerText: string
  triggerThread?: MessageThreadReference | null
  recentMessages: readonly SharedConversationHistoryEntry[]
  /** Permitted peer Bots currently active in this conversation (`mentionable_by === 'members'` or same owner, excluding self). */
  peerBots?: readonly PermittedPeerBotSummary[]
}

export type ActiveClaimedRunHandle = {
  runId: string
  botId: BotId
  delegationId?: string | null
  delegationSettled?: boolean
  sessionId: string | null
  itemUid: string | null
  policy: ResolvedTurnToolPolicy | null
  /** The conversation as read for the turn, for the owner's local notices about it. */
  conversation: { kind: SharedGroupItemConversationKind; title: string } | null
  controller: AbortController
  canceled: boolean
  heartbeat: RunHeartbeatController | null
  triggerThread: MessageThreadReference | null
}

export type TurnItemState = {
  getItemUid: () => string | null
  ensureItemUid: () => Promise<string | null>
}
