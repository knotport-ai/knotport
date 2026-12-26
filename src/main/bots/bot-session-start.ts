// What a new chat in a bot's Home starts with.
import type { BotConversationActsFor } from '../runtime/orchestration/db/bot-requests/bot-conversation-acts-for-store'
import type { InProcessCreateOptions } from '../native-chat/agent-session-wire/acquisition/structured-agent-session-create-options'
import type { BotRunFields } from './bot-run-message-body'
import type { CallerPrivilegeCeiling } from './bot-request-policy'
import type { ResolvedTurnToolPolicy } from './shared-groups/non-owner-tool-policy'

export type BotOpenAiDotsLaunchOptions = {
  /** Fail-closed confinement flag; non-owner turns never receive owner Knotport MCP tools. */
  confined: boolean
  /** Whether owner turns attach Knotport Network Remote MCP tools. Ignored when confined. */
  attachKnotportMcp: boolean
}

export type BotSessionStart = {
  sessionId?: string
  explicitAgent?: boolean
  /** Ignore model choices remembered from unrelated chats. */
  useBotDefaults?: boolean
  /** Listening already checked the provider and resolved the entire session launch. */
  listeningLaunch?: true
  /** A group or DM turn's start: its runner decides provider failover for the turn alone, so the
   *  start never re-decides it or writes another agent into the bot. */
  scoped?: true
  message?: { text: string; clientMessageId: string; run?: BotRunFields }
  /** The workspace it runs in; the bot's home when absent. */
  worktree?: string
  /** Background work that cancels instead of installing the host once it is shutting down. */
  refuseDuringShutdown?: true
  /** True for non-owner or UCP confined turns; never escalates to YOLO/full-access. */
  confined?: boolean
  /** Frozen non-owner/UCP confinement policy threaded to the agent spawn layer. */
  turnPolicy?: ResolvedTurnToolPolicy
  /** Per-session OpenAI Dots confinement and MCP attachment options. */
  openAiDotsLaunch?: BotOpenAiDotsLaunchOptions
  /** Monotonic privilege ceiling inherited from a handoff caller or webhook trigger. */
  permissionCeiling?: CallerPrivilegeCeiling
  /** Marks this session tainted because untrusted external/webhook input entered its context. */
  tainted?: boolean
} & (
  | {
      background: true
      /** Whom the conversation acts for, recorded before it starts; unrecorded, its first message says. */
      actsFor?: BotConversationActsFor
    }
  // A chat with a tab names whom it acts for before it starts, which names whose tab it is.
  | { background?: undefined; actsFor: BotConversationActsFor }
) &
  InProcessCreateOptions
