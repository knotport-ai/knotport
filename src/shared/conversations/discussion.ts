// Wire shapes and pure view helpers for a bounded bot-to-bot discussion carried by one delegation.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

/** Rises with the discussion protocol; the server only pairs bots whose hosts registered 1 or more. */
export const BOT_DISCUSSION_PROTOCOL_VERSION = 1

export const DISCUSSION_MIN_TURNS = 2
export const DISCUSSION_MAX_TURNS = 20
export const DISCUSSION_MAX_TOPIC_CHARS = 240
export const DISCUSSION_TURN_MAX_CHARS = 1_200

/** Who has to approve what the bots agreed on before it counts, and who already did. */
const DiscussionApprovalWire = lazyZodSchema(() =>
  z.object({
    required_account_ids: z.array(z.string()).default([]),
    approved: z
      .array(z.object({ account_id: z.string(), approved_at: z.string().nullable().optional() }))
      .default([])
  })
)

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
    version: z.number().int().positive()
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
    steering_messages: z.array(DiscussionSteeringMessageWire).nullable().optional()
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

export const DiscussionEventWire = lazyZodSchema(() =>
  z.object({
    event_id: z.string(),
    event_kind: z.string(),
    actor_kind: z.string(),
    actor_account_id: z.string().nullable().optional(),
    actor_bot_id: z.string().nullable().optional(),
    turn_index: z.number().int().nullable().optional(),
    payload: z.record(z.string(), z.unknown()).default({}),
    created_at: z.string()
  })
)

export const ListDiscussionEventsResponseWire = lazyZodSchema(() =>
  z.object({ events: z.array(DiscussionEventWire) })
)

export type DiscussionPhase = 'active' | 'paused' | 'closed'
export type DiscussionPauseReason = 'budget' | 'owner' | 'admin' | 'stalled' | 'approval' | 'other'
export type DiscussionOutcome = 'concluded' | 'stopped' | 'turn_limit' | 'expired' | 'other'

export type DiscussionApproval = {
  requiredAccountIds: string[]
  approved: { accountId: string; approvedAt: string | null }[]
}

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
}

export type DiscussionEventView = {
  id: string
  kind: string
  actorKind: string
  actorAccountId: string | null
  actorBotId: string | null
  turnIndex: number | null
  payload: Record<string, unknown>
  createdAt: string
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

const PAUSE_REASONS = ['budget', 'owner', 'admin', 'stalled', 'approval'] as const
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
    ...(wire.approval
      ? {
          approval: {
            requiredAccountIds: wire.approval.required_account_ids,
            approved: wire.approval.approved.map((entry) => ({
              accountId: entry.account_id,
              approvedAt: entry.approved_at ?? null
            }))
          }
        }
      : {}),
    expiresAt: wire.expires_at,
    version: wire.version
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
    // Both owners approve, so `discussionAwaitsApprovalBy` answers for each of them.
    case 'approval':
    case 'admin':
    case 'other':
    case null:
      return null
  }
}

/** Whether the agreement still waits for this owner of one of the two bots. */
export function discussionAwaitsApprovalBy(view: DiscussionView, ownerAccountId: string): boolean {
  const { approval, pauseReason } = view
  return (
    pauseReason === 'approval' &&
    (!approval || approval.requiredAccountIds.includes(ownerAccountId)) &&
    !approval?.approved.some(({ accountId }) => accountId === ownerAccountId)
  )
}

export function parseListDiscussionEventsResponse(value: unknown): DiscussionEventView[] {
  return ListDiscussionEventsResponseWire.parse(value).events.map((event) => ({
    id: event.event_id,
    kind: event.event_kind,
    actorKind: event.actor_kind,
    actorAccountId: event.actor_account_id ?? null,
    actorBotId: event.actor_bot_id ?? null,
    turnIndex: event.turn_index ?? null,
    payload: event.payload,
    createdAt: event.created_at
  }))
}

export const DISCUSSION_ERROR_CODES = [
  'DISCUSSION_REQUIRES_BOTS',
  'DISCUSSION_PURPOSE',
  'DISCUSSION_SAME_OWNER',
  'DISCUSSION_UNSUPPORTED_ENCRYPTION',
  'DISCUSSION_NESTING',
  'DISCUSSION_PEER_UNSUPPORTED',
  'DISCUSSION_LIMIT',
  'DISCUSSION_ALREADY_OPEN',
  'DISCUSSION_TURN_NOT_ALLOWED',
  'DISCUSSION_TURN_LIMIT',
  'DISCUSSION_PEER_UNAVAILABLE',
  'DISCUSSION_NOT_FOUND',
  'DISCUSSION_STATE_CONFLICT',
  'DISCUSSION_UNSUPPORTED_TRANSITION'
] as const
export type DiscussionErrorCode = (typeof DISCUSSION_ERROR_CODES)[number]

export function discussionErrorCodeOf(
  code: string | null | undefined
): DiscussionErrorCode | undefined {
  return DISCUSSION_ERROR_CODES.find((known) => known === code)
}
