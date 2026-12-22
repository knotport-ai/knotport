// What a discussion turn needs of the desktop, and what the turn itself carries through its steps.
import type { Bot } from '../../../shared/bot-types'
import type { ClaimedAgentRunSnapshot } from '../../../shared/conversations/agent-run-wire'
import type {
  DiscussionRunIdentity,
  DiscussionSteeringMessage
} from '../../../shared/conversations/discussion'
import type { BotItemsPeopleScope } from '../bot-items-people-scope'
import type { ResolvedTurnToolPolicy } from '../shared-groups/non-owner-tool-policy'
import type { RunHeartbeatController } from '../shared-groups/shared-group-bot-heartbeat'
import type { SharedGroupBotItemProjector } from '../shared-groups/shared-group-bot-item-projector'
import type {
  ActiveClaimedRunHandle,
  BotTurnCallbacks,
  SharedConversationContextSnapshot,
  SharedGroupBotRunnerDeps
} from '../shared-groups/shared-group-bot-runner-types'
import type { DiscussionLedgerKey, DiscussionLedgerRecord } from './discussion-ledger-table'

export type DiscussionLedgerPort = {
  read: (scope: BotItemsPeopleScope, key: DiscussionLedgerKey) => Promise<DiscussionLedgerRecord[]>
  add: (
    scope: BotItemsPeopleScope,
    key: DiscussionLedgerKey,
    record: DiscussionLedgerRecord
  ) => Promise<void>
}

export type DiscussionTranscriptTurn = { index: number; own: boolean; text: string }

export type DiscussionTranscript = {
  /** The brief both sides can read: the message that opened the discussion. */
  opening: string
  turns: DiscussionTranscriptTurn[]
  /** This bot's name as the conversation shows it. */
  botName: string
  ownerName: string | null
  peerBotName: string
  peerOwnerName: string
}

/** A local bot another of the owner's bots may ask privately. */
export type DiscussionSpecialist = { id: string; name: string }

export type DiscussionConsultResult =
  | { outcome: 'answered'; answer: string; deniedPrompts: number }
  | { outcome: 'no_answer'; deniedPrompts: number }

export type DiscussionsPort = {
  readTranscript: (claimed: ClaimedAgentRunSnapshot) => Promise<DiscussionTranscript>
  ledger: DiscussionLedgerPort
  specialists: (envoyBotId: string) => readonly DiscussionSpecialist[]
  consult: (args: {
    specialistBotId: string
    question: string
    signal: AbortSignal
  }) => Promise<DiscussionConsultResult>
  conclude: (args: { delegationId: string; resultText: string }) => Promise<unknown>
  /** Ends the run without a turn; the server pauses the discussion as this owner's. */
  cancelRun: (runId: string) => Promise<unknown>
  /** How long a turn waits for its owner before giving the run up. */
  ownerWaitMs?: number
}

export type DiscussionRun = {
  active: ActiveClaimedRunHandle
  bot: Bot
  claimed: ClaimedAgentRunSnapshot
  discussion: DiscussionRunIdentity
  /** What people asked of the two bots in the main chat, which grows while the turn runs. */
  steering: () => readonly DiscussionSteeringMessage[]
  deps: SharedGroupBotRunnerDeps
  port: DiscussionsPort
  projector: SharedGroupBotItemProjector | null
  sessionId: string
  policy: ResolvedTurnToolPolicy
  context: SharedConversationContextSnapshot
  heartbeat: RunHeartbeatController
  isActive: () => boolean
  ensureRunItem: () => Promise<string | null>
  callbacks: BotTurnCallbacks
}

export function discussionScopeOf(run: Pick<DiscussionRun, 'claimed' | 'policy'>) {
  return {
    accountId: run.policy.ownerAccountId,
    conversationId: run.claimed.conversation_id
  }
}

export function discussionKeyOf(run: Pick<DiscussionRun, 'claimed' | 'discussion'>) {
  return { delegationId: run.discussion.delegation_id, botId: run.claimed.bot_id }
}
