// The parts of a bot discussion that people act on: its open questions, the exact draft they sign and
// who signed it. Open strings on purpose: a word a later server adds must never make a snapshot unreadable.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const DISCUSSION_FINAL_DRAFT_MAX_BYTES = 32 * 1024

const ActorWire = lazyZodSchema(() =>
  z.object({
    kind: z.string(),
    bot_id: z.string().nullable().optional(),
    account_id: z.string().nullable().optional()
  })
)

export const DiscussionQuestionWire = lazyZodSchema(() =>
  z.object({
    id: z.string().min(1),
    question: z.string(),
    asked_by_bot_id: z.string().nullable().optional(),
    asked_in_turn: z.number().int().nullable().optional(),
    addressed_to: z.string(),
    addressed_account_id: z.string().nullable().optional(),
    status: z.string(),
    answer: z.string().nullable().optional(),
    answered_by: ActorWire.nullable().optional(),
    answered_in_turn: z.number().int().nullable().optional(),
    answered_at: z.string().nullable().optional(),
    created_at: z.string().nullable().optional()
  })
)
export type DiscussionQuestionSnapshot = z.infer<typeof DiscussionQuestionWire>

export const DiscussionFinalDraftWire = lazyZodSchema(() =>
  z.object({
    version: z.number().int().positive(),
    sha256: z.string().min(1),
    text: z.string(),
    turn_index: z.number().int().nullable().optional(),
    message_id: z.string().nullable().optional(),
    proposed_by: ActorWire.nullable().optional(),
    has_key_actions: z.boolean().optional(),
    key_actions: z.array(z.string()).nullable().optional(),
    proposed_at: z.string().nullable().optional(),
    status: z.string()
  })
)
export type DiscussionFinalDraftSnapshot = z.infer<typeof DiscussionFinalDraftWire>

export const DiscussionQuestionCountsWire = lazyZodSchema(() =>
  z.object({
    open: z.number().int().nonnegative().default(0),
    answered: z.number().int().nonnegative().default(0),
    open_for_account_ids: z.array(z.string()).default([])
  })
)

export const DiscussionApprovalWire = lazyZodSchema(() =>
  z.object({
    required_account_ids: z.array(z.string()).default([]),
    approved: z
      .array(
        z.object({
          account_id: z.string(),
          approved_at: z.string().nullable().optional(),
          method: z.string().nullable().optional(),
          tier: z.string().nullable().optional()
        })
      )
      .default([]),
    pending_account_ids: z.array(z.string()).nullable().optional(),
    final_draft_version: z.number().int().nullable().optional(),
    final_draft_sha256: z.string().nullable().optional()
  })
)

export type DiscussionActorView = {
  kind: 'bot' | 'person'
  botId: string | null
  accountId: string | null
}

export type DiscussionQuestionView = {
  id: string
  question: string
  askedByBotId: string | null
  askedInTurn: number | null
  addressedTo: 'bot' | 'owner'
  addressedAccountId: string | null
  open: boolean
  answer: string | null
  answeredBy: DiscussionActorView | null
  answeredAt: string | null
  createdAt: string | null
}

export type DiscussionFinalDraftStatus =
  | 'pending_signoff'
  | 'agreed'
  | 'superseded'
  | 'declined'
  | 'stopped'
  | 'other'

export type DiscussionFinalDraftView = {
  version: number
  sha256: string
  /** The exact words the owners sign, never shortened or reworded. */
  text: string
  turnIndex: number | null
  messageId: string | null
  proposedBy: DiscussionActorView | null
  hasKeyActions: boolean
  keyActions: string[]
  proposedAt: string | null
  status: DiscussionFinalDraftStatus
}

export type DiscussionQuestionCounts = {
  open: number
  answered: number
  openForAccountIds: string[]
}

export type DiscussionApprovalEntry = {
  accountId: string
  approvedAt: string | null
  /** `automatic` when the owner's sign-off tier confirmed it without a click. */
  method: 'manual' | 'automatic'
  tier: string | null
}

export type DiscussionApproval = {
  requiredAccountIds: string[]
  approved: DiscussionApprovalEntry[]
  /** Absent from an older server, where it is whoever is required and has not approved. */
  pendingAccountIds?: string[]
  finalDraftVersion?: number
  finalDraftSha256?: string
}

export function discussionActorOf(
  wire: z.infer<typeof ActorWire> | null | undefined
): DiscussionActorView | null {
  return wire
    ? {
        kind: wire.kind === 'person' ? 'person' : 'bot',
        botId: wire.bot_id ?? null,
        accountId: wire.account_id ?? null
      }
    : null
}

export function toDiscussionQuestionView(wire: DiscussionQuestionSnapshot): DiscussionQuestionView {
  return {
    id: wire.id,
    question: wire.question,
    askedByBotId: wire.asked_by_bot_id ?? null,
    askedInTurn: wire.asked_in_turn ?? null,
    addressedTo: wire.addressed_to === 'owner' ? 'owner' : 'bot',
    addressedAccountId: wire.addressed_account_id ?? null,
    // Anything but `answered` still blocks the final draft on the server.
    open: wire.status !== 'answered',
    answer: wire.answer ?? null,
    answeredBy: discussionActorOf(wire.answered_by),
    answeredAt: wire.answered_at ?? null,
    createdAt: wire.created_at ?? null
  }
}

const DRAFT_STATUSES = ['pending_signoff', 'agreed', 'superseded', 'declined', 'stopped'] as const

export function toDiscussionFinalDraftView(
  wire: DiscussionFinalDraftSnapshot
): DiscussionFinalDraftView {
  const keyActions = wire.key_actions ?? []
  return {
    version: wire.version,
    sha256: wire.sha256,
    text: wire.text,
    turnIndex: wire.turn_index ?? null,
    messageId: wire.message_id ?? null,
    proposedBy: discussionActorOf(wire.proposed_by),
    hasKeyActions: wire.has_key_actions === true || keyActions.length > 0,
    keyActions: [...keyActions],
    proposedAt: wire.proposed_at ?? null,
    status: DRAFT_STATUSES.find((status) => status === wire.status) ?? 'other'
  }
}

export function toDiscussionApproval(
  wire: z.infer<typeof DiscussionApprovalWire>
): DiscussionApproval {
  return {
    requiredAccountIds: wire.required_account_ids,
    approved: wire.approved.map((entry) => ({
      accountId: entry.account_id,
      approvedAt: entry.approved_at ?? null,
      method: entry.method === 'automatic' ? 'automatic' : 'manual',
      tier: entry.tier ?? null
    })),
    ...(wire.pending_account_ids ? { pendingAccountIds: wire.pending_account_ids } : {}),
    ...(wire.final_draft_version ? { finalDraftVersion: wire.final_draft_version } : {}),
    ...(wire.final_draft_sha256 ? { finalDraftSha256: wire.final_draft_sha256 } : {})
  }
}
