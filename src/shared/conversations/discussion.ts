// Wire shapes and pure view helpers for a bounded bot-to-bot discussion carried by one delegation.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import {
  DiscussionApprovalWire,
  DiscussionFinalDraftWire,
  DiscussionQuestionCountsWire,
  DiscussionQuestionWire,
  toDiscussionApproval,
  toDiscussionFinalDraftView,
  type DiscussionApproval,
  type DiscussionFinalDraftView,
  type DiscussionQuestionCounts
} from './discussion-records'

export type { DiscussionApproval } from './discussion-records'

/** Rises with the discussion protocol; the server only pairs bots whose hosts registered 1 or more. It says
 *  what the host speaks, never which agent a bot runs on. */
export const BOT_DISCUSSION_PROTOCOL_VERSION = 2

export const DISCUSSION_MIN_TURNS = 2
export const DISCUSSION_MAX_TURNS = 20
/** The most turns any discussion can have; revision 2 counts 20 rounds of two. */
export const DISCUSSION_TRANSCRIPT_MAX_TURNS = 40
export const DISCUSSION_MAX_TOPIC_CHARS = 240
export const DISCUSSION_TURN_MAX_CHARS = 1_200

/** What a person wrote in the main chat, mentioning one of the two bots, to steer their discussion. */
export const DiscussionSteeringMessageWire = lazyZodSchema(() =>
  z.object({
    message_id: z.string(),
    sender_user_id: z.string().nullable().optional(),
    sender_name: z.string().nullable().optional(),
    body: z.string(),
    created_at: z.string().nullable().optional(),
    /** `comment` when it was written under the item and not in the main chat. */
    source: z.string().nullable().optional()
  })
)
export type DiscussionSteeringMessage = z.infer<typeof DiscussionSteeringMessageWire>

// Open strings on purpose: a value a later server adds must never make a whole snapshot unreadable.
export const DiscussionSnapshotWire = lazyZodSchema(() =>
  z.object({
    thread_id: z.string().min(1),
    topic: z.string(),
    phase: z.string(),
    pause_reason: z.string().nullable().optional(),
    outcome: z.string().nullable().optional(),
    turn_count: z.number().int().nonnegative(),
    turn_budget: z.number().int().positive(),
    max_turns: z.number().int().positive(),
    initiator_bot_id: z.string(),
    invitee_bot_id: z.string(),
    next_speaker_bot_id: z.string().nullable().optional(),
    last_turn_message_id: z.string().nullable().optional(),
    /** The main-chat message that reports the conclusion, once the server has posted one. */
    outcome_message_id: z.string().nullable().optional(),
    approval: DiscussionApprovalWire.nullable().optional(),
    /** The latest ones, and only where one delegation is read by itself. */
    steering_messages: z.array(DiscussionSteeringMessageWire).nullable().optional(),
    expires_at: z.string(),
    version: z.number().int().positive(),
    revision: z.number().int().optional(),
    opener_bot_id: z.string().nullable().optional(),
    initiator_consented: z.boolean().optional(),
    round_budget: z.number().int().positive().optional(),
    max_rounds: z.number().int().positive().optional(),
    rounds_completed: z.number().int().nonnegative().optional(),
    current_round: z.number().int().positive().optional(),
    question_counts: DiscussionQuestionCountsWire.nullable().optional(),
    final_draft: DiscussionFinalDraftWire.nullable().optional(),
    taken_over_account_ids: z.array(z.string()).nullable().optional(),
    awaiting_person_account_id: z.string().nullable().optional(),
    close_reason: z.string().nullable().optional()
  })
)
export type DiscussionSnapshot = z.infer<typeof DiscussionSnapshotWire>

export const CreateDiscussionInputWire = lazyZodSchema(() =>
  z.object({
    topic: z.string().trim().min(1).max(DISCUSSION_MAX_TOPIC_CHARS).optional(),
    max_turns: z.number().int().min(DISCUSSION_MIN_TURNS).max(DISCUSSION_MAX_TURNS).optional()
  })
)
export type CreateDiscussionInput = z.infer<typeof CreateDiscussionInputWire>

export const DiscussionRunIdentityWire = lazyZodSchema(() =>
  z.object({
    delegation_id: z.string().min(1),
    thread_id: z.string().min(1),
    role: z.string(),
    turn_index: z.number().int().positive(),
    topic: z.string().optional(),
    turn_budget: z.number().int().positive().optional(),
    max_turns: z.number().int().positive().optional(),
    peer_bot_id: z.string().optional(),
    peer_owner_account_id: z.string().optional(),
    initiator_account_id: z.string().optional(),
    origin_message_id: z.string().optional(),
    steering_messages: z.array(DiscussionSteeringMessageWire).nullable().optional(),
    revision: z.number().int().optional(),
    discussion_id: z.string().optional(),
    round_index: z.number().int().positive().optional(),
    round_budget: z.number().int().positive().optional(),
    max_rounds: z.number().int().positive().optional(),
    /** Turn 1 of revision 2, which the initiator's bot writes. */
    opening: z.boolean().optional(),
    brief: z.string().nullable().optional(),
    /** The initiator's owner started this discussion, so they are never asked again. */
    initiator_consented: z.boolean().optional(),
    peer_bot_name: z.string().nullable().optional(),
    peer_owner_name: z.string().nullable().optional(),
    questions: z.array(DiscussionQuestionWire).nullable().optional(),
    final_draft: DiscussionFinalDraftWire.nullable().optional()
  })
)
export type DiscussionRunIdentity = z.infer<typeof DiscussionRunIdentityWire>

/** Asks the opening bot to tell the chat how its discussion stands. It holds only what the chat can read. */
export const DiscussionReportIdentityWire = lazyZodSchema(() =>
  z.object({
    delegation_id: z.string().min(1),
    thread_id: z.string().min(1),
    topic: z.string().optional(),
    kind: z.string(),
    outcome: z.string().nullable().optional(),
    result_text: z.string().nullable().optional(),
    turn_count: z.number().int().nonnegative().optional(),
    peer_bot_id: z.string().optional(),
    peer_owner_account_id: z.string().optional(),
    origin_message_id: z.string().optional(),
    approvals: z
      .array(z.object({ account_id: z.string(), approved_at: z.string().nullable().optional() }))
      .nullable()
      .optional(),
    steering_messages: z.array(DiscussionSteeringMessageWire).nullable().optional()
  })
)
export type DiscussionReportIdentity = z.infer<typeof DiscussionReportIdentityWire>

export type DiscussionPhase = 'active' | 'paused' | 'closed'
export type DiscussionPauseReason =
  | 'budget'
  | 'owner'
  | 'admin'
  | 'stalled'
  | 'approval'
  | 'question'
  | 'bot_offline'
  | 'other'
export type DiscussionOutcome = 'concluded' | 'stopped' | 'turn_limit' | 'expired' | 'other'

export type DiscussionCloseReason =
  | 'agreed'
  | 'stopped'
  | 'declined'
  | 'turn_limit'
  | 'expired'
  | 'other'

export type DiscussionView = {
  threadId: string
  topic: string
  phase: DiscussionPhase
  pauseReason: DiscussionPauseReason | null
  outcome: DiscussionOutcome | null
  turnCount: number
  turnBudget: number
  maxTurns: number
  initiatorBotId: string
  inviteeBotId: string
  nextSpeakerBotId: string | null
  lastTurnMessageId: string | null
  outcomeMessageId: string | null
  /** Set while the agreement waits for approval, and after it was approved. */
  approval?: DiscussionApproval
  expiresAt: string
  version: number
  /** 2 is initiator first, with open questions, an exact draft and sign-off tiers. */
  revision: number
  /** Two turns are one round; an older server's snapshot is counted the same way. */
  currentRound: number
  roundBudget: number
  maxRounds: number
  questionCounts: DiscussionQuestionCounts
  finalDraft: DiscussionFinalDraftView | null
  takenOverAccountIds: string[]
  awaitingPersonAccountId: string | null
  closeReason: DiscussionCloseReason | null
}

export type DiscussionSteeringView = {
  messageId: string
  accountId: string | null
  text: string
  createdAt: string | null
}

/** The main chat's messages alone: a comment is read from the delegation's own list. */
export function discussionSteeringOf(
  wire: DiscussionSnapshot | null | undefined
): DiscussionSteeringView[] {
  const messages = wire?.steering_messages ?? []
  return messages
    .filter(({ source }) => source !== 'comment')
    .map((message) => ({
      messageId: message.message_id,
      accountId: message.sender_user_id ?? null,
      text: message.body,
      createdAt: message.created_at ?? null
    }))
}

const PAUSE_REASONS = [
  'budget',
  'owner',
  'admin',
  'stalled',
  'approval',
  'question',
  'bot_offline'
] as const
const CLOSE_REASONS = ['agreed', 'stopped', 'declined', 'turn_limit', 'expired'] as const
const OUTCOMES = ['concluded', 'stopped', 'turn_limit', 'expired'] as const

function knownOrOther<T extends string>(
  value: string | null | undefined,
  known: readonly T[]
): T | 'other' {
  return known.find((word) => word === value) ?? 'other'
}

/** Reads a snapshot from a server that may be newer: unknown words become `other`, and an unknown phase
 *  follows whether the delegation carrying it is still open. */
export function toDiscussionView(
  wire: DiscussionSnapshot,
  delegationOpen: boolean
): DiscussionView {
  const phase: DiscussionPhase =
    wire.phase === 'active' || wire.phase === 'paused' || wire.phase === 'closed'
      ? wire.phase
      : delegationOpen
        ? 'active'
        : 'closed'
  const maxRounds = wire.max_rounds ?? Math.ceil(wire.max_turns / 2)
  return {
    threadId: wire.thread_id,
    topic: wire.topic,
    phase,
    pauseReason: phase === 'paused' ? knownOrOther(wire.pause_reason, PAUSE_REASONS) : null,
    outcome: phase === 'closed' ? knownOrOther(wire.outcome, OUTCOMES) : null,
    turnCount: wire.turn_count,
    turnBudget: wire.turn_budget,
    maxTurns: wire.max_turns,
    initiatorBotId: wire.initiator_bot_id,
    inviteeBotId: wire.invitee_bot_id,
    nextSpeakerBotId: wire.next_speaker_bot_id ?? null,
    lastTurnMessageId: wire.last_turn_message_id ?? null,
    outcomeMessageId: wire.outcome_message_id ?? null,
    ...(wire.approval ? { approval: toDiscussionApproval(wire.approval) } : {}),
    expiresAt: wire.expires_at,
    version: wire.version,
    revision: wire.revision ?? 1,
    currentRound: wire.current_round ?? Math.min(Math.floor(wire.turn_count / 2) + 1, maxRounds),
    roundBudget: wire.round_budget ?? Math.ceil(wire.turn_budget / 2),
    maxRounds,
    questionCounts: {
      open: wire.question_counts?.open ?? 0,
      answered: wire.question_counts?.answered ?? 0,
      openForAccountIds: wire.question_counts?.open_for_account_ids ?? []
    },
    finalDraft: wire.final_draft ? toDiscussionFinalDraftView(wire.final_draft) : null,
    takenOverAccountIds: wire.taken_over_account_ids ?? [],
    awaitingPersonAccountId: wire.awaiting_person_account_id ?? null,
    closeReason:
      phase === 'closed' && wire.close_reason
        ? knownOrOther(wire.close_reason, CLOSE_REASONS)
        : null
  }
}

/** The bot whose owner a paused discussion waits for, or null when neither can restart it alone. */
export function discussionWaitsOnBot(view: DiscussionView): string | null {
  switch (view.pauseReason) {
    case 'budget':
      // Either owner may continue; the one who opened it is asked, so one pause never asks twice.
      return view.initiatorBotId
    case 'owner':
    case 'stalled':
      return view.nextSpeakerBotId
    // Both owners approve, so `discussionAwaitsApprovalBy` answers for each of them. A question
    // names whom it waits for, and an offline bot resumes by itself.
    case 'approval':
    case 'admin':
    case 'question':
    case 'bot_offline':
    case 'other':
    case null:
      return null
  }
}

/** Whether the agreement still waits for this owner of one of the two bots. */
export function discussionAwaitsApprovalBy(view: DiscussionView, ownerAccountId: string): boolean {
  const { approval, pauseReason } = view
  if (pauseReason === 'approval' && approval?.pendingAccountIds) {
    return approval.pendingAccountIds.includes(ownerAccountId)
  }
  return (
    pauseReason === 'approval' &&
    (!approval || approval.requiredAccountIds.includes(ownerAccountId)) &&
    !approval?.approved.some(({ accountId }) => accountId === ownerAccountId)
  )
}

/** Whether an open question waits for this owner's answer. */
export function discussionAwaitsAnswerBy(view: DiscussionView, ownerAccountId: string): boolean {
  return view.phase !== 'closed' && view.questionCounts.openForAccountIds.includes(ownerAccountId)
}
