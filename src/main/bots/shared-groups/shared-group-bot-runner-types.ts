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
import type { ContactProfileRead } from '../../people/contact-visible-profile'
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
  PermittedPeerBotSummary,
  SharedConversationHistoryEntry,
  CoMentionedBot
} from './shared-group-bot-turn-prompt'
import type { SharedChatTurnContext } from '../../../shared/conversations/shared-chat-context-contract'
import type { SharedChatMemoryTurn } from './shared-chat-memory'
import type { ConversationParticipant } from './conversation-participants'
import type { DelegatedRequest } from './delegated-request'
import type { OwnerProfileGuard } from './owner-profile-guard'
import type { StepEventInput } from './step-label-sanitizer'
import type { DiscussionsPort } from '../discussions/discussion-ports'
import type { NonOwnerTrustStore } from './non-owner-trust-store'
import type { SharedBotPendingApprovalRegistry } from './shared-bot-pending-approvals'
import type { TriggerBurstPorts } from './trigger-burst-hold'
import type { OwnerCommandVerifier } from '../../security/owner-command-verifier'

export type SharedConversationContextSnapshot = {
  conversationId: ConversationId
  kind: SharedGroupItemConversationKind
  title: string
  /** Peer account ID for 1:1 direct messages, used to key the per-contact scoped workspace. */
  scopeId?: string
  /** The trigger message's own words, which an owner's signature covers. */
  triggerText: string
  /** The whole request, when the trigger is one of several short messages sent in a row. */
  triggerBurst?: { text: string; count: number; span: string }
  triggerSenderAccountId?: AccountId
  triggerThread?: MessageThreadReference | null
  /** Set when the trigger is a delegation, whose message holds only the subject. */
  delegatedRequest?: DelegatedRequest
  /** The people and Bots in the conversation now, under their public names. */
  participants?: readonly ConversationParticipant[]
  recentMessages: readonly SharedConversationHistoryEntry[]
  /** Permitted peer Bots currently active in this conversation (`mentionable_by === 'members'` or same owner, excluding self). */
  peerBots?: readonly PermittedPeerBotSummary[]
  /** Other active bots the trigger message mentions. */
  coMentionedBots?: readonly CoMentionedBot[]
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
  /** The turn's session was seen busy, so its run is still making progress. */
  onAlive?: () => void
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
      /** Both absent for a message about a run that is already settled. */
      runId?: string
      leaseToken?: string
      body: string
      metadata: Record<string, unknown>
    }
  ) => Promise<unknown>
}

export type SharedGroupBotDelegationsPort = {
  accept: (args: { delegationId: string }) => Promise<unknown>
  complete: (args: { delegationId: string; summary?: string | null }) => Promise<unknown>
  decline: (args: { delegationId: string; reason?: string | null }) => Promise<unknown>
  fail: (args: { delegationId: string; reason?: string | null }) => Promise<unknown>
}

export type SharedGroupBotRunnerDeps = {
  listBots: () => readonly Bot[]
  getDeviceId: () => string | null
  withAuth: WithSyncAuth
  /** Renews this computer's hold on one of its bots; false when it is not the bot's host. */
  renewBotHost?: (botId: BotId) => Promise<boolean>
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
    selfBotId?: BotId,
    /** The trigger's frozen place in the conversation: nothing sent after it reaches the turn. */
    triggerSequence?: number,
    /** The last message of the same request, when it went on after the trigger. */
    throughSequence?: number
  ) => Promise<SharedConversationContextSnapshot>
  /** What this chat already asked the bot, from before the messages the turn quotes. */
  readChatMemory?: (args: {
    claimed: ClaimedAgentRunSnapshot
    context: SharedChatTurnContext
    beforeSequence: number
  }) => Promise<readonly SharedChatMemoryTurn[]>
  /** False once this computer knows the requester may no longer ask the bot in that chat. */
  mayStillAsk?: (
    run: Pick<
      ClaimedAgentRunSnapshot,
      'conversation_id' | 'bot_id' | 'requester_account_id' | 'trigger_kind'
    >
  ) => boolean
  /** Waits for the rest of a request sent as several short messages; absent, every run starts at once. */
  triggerBursts?: TriggerBurstPorts
  /** Asks what the other person in the owner's 1:1 chat may read about them now; null on any other turn. */
  resolveDirectOwnerProfile?: (
    claimed: ClaimedAgentRunSnapshot,
    context: SharedConversationContextSnapshot
  ) => Promise<ContactProfileRead | null>
  resolveConversationScope?: (args: {
    conversationId: ConversationId
    conversationKind: SharedGroupItemConversationKind
    scopeId?: string
    title?: string
    /** The Project the bot works for; its consensus joins the chat's files. */
    projectId?: string
  }) => Promise<ConversationMemoryScopeContext | null>
  executeTurn: (input: ExecuteBotTurnInput) => Promise<{ replyText: string }>
  /** Optional provider failover resolver for pre-flight checks and reactive switches on a failed turn. */
  resolveFailoverProvider?: ResolveBotTurnFailoverFn
  /** The owner's model policy for the bot in this conversation, kept on this computer only; absent
   *  or `inherit`, the bot's own primary and fallbacks. */
  resolveModelPolicy?: (botId: string, conversationId: string) => BotConversationModelPolicy | null
  /** Owner-local notice of a failover; never part of what the conversation's members receive. */
  onProviderSwitched?: (info: BotProviderSwitchNotice) => void
  /** Owner-local notice of a failed turn another requester saw only generically, or of a finished
   *  reply that was kept back; resolves true once the owner has it. */
  onTurnFailed?: (info: BotTurnFailureNotice) => Promise<boolean> | void
  onReplyPublishFailed?: (run: ClaimedAgentRunSnapshot) => void
  stopSession?: (sessionId: string) => Promise<void>
  /** A run this computer worked on ended, or was given away, elsewhere. */
  onRunEndedElsewhere?: (runId: string, end: RunEndedElsewhere) => void
  botItems?: SharedGroupBotItemsPort
  /** Optional server delegation lifecycle port so claimed delegation runs settle cleanly. */
  delegations?: SharedGroupBotDelegationsPort
  /** What a turn of a bot-to-bot discussion needs; without it such a run fails rather than run as another. */
  discussions?: DiscussionsPort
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
  runStallMs?: number
  now?: () => number
  onError?: (error: unknown) => void
}

export type ActiveClaimedRunHandle = {
  runId: string
  /** The server queued this run again while it was still in hand here. */
  requeued?: boolean
  botId: BotId
  delegationId?: string | null
  delegationSettled?: boolean
  /** A turn of a discussion or its report, whose item and delegation are not the run's to settle. */
  discussion?: boolean
  sessionId: string | null
  itemUid: string | null
  policy: ResolvedTurnToolPolicy | null
  /** The conversation as read for the turn, for the owner's local notices about it. */
  conversation: { kind: SharedGroupItemConversationKind; title: string } | null
  controller: AbortController
  canceled: boolean
  /** Settled here while its turn may still be running: nothing that turn does counts any more. */
  givenUp?: boolean
  /** Lets go of the turn without waiting for it to notice that it was stopped. */
  release?: (error: Error) => void
  /** The server gave the run away, and this computer may claim it again. */
  leaseLost?: boolean
  heartbeat: RunHeartbeatController | null
  /** What the owner's turn was given of their profile, held until the run is over. */
  profileGuard?: OwnerProfileGuard | null
  triggerThread: MessageThreadReference | null
}

/** How a run ended that this computer was still working on. */
export type RunEndedElsewhere = {
  /** Set when the server ended it; its delegation has failed there already. */
  failureCode?: string
  /** Set when it was canceled and the server says why. */
  cancelCode?: string | null
  /** Set when the lease alone was lost: the run may go on, here or on another computer. */
  leaseLost?: boolean
}

export type TurnItemState = {
  getItemUid: () => string | null
  ensureItemUid: () => Promise<string | null>
}
