// Whether a message that mentions two people's bots started their discussion, and if not, why.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import type { DiscussionErrorCode } from './discussion-error-codes'

export const DISCUSSION_NOT_STARTED_REASONS = [
  'PRIVATE_MODE_UNSUPPORTED',
  'PEER_VERSION_UNSUPPORTED',
  'INITIATOR_VERSION_UNSUPPORTED',
  'PEER_BOT_OFFLINE',
  'INITIATOR_BOT_OFFLINE',
  'PEER_BOT_UNAVAILABLE',
  'INITIATOR_BOT_UNAVAILABLE',
  'DISCUSSION_ALREADY_OPEN',
  'DISCUSSION_LIMIT',
  'TOO_MANY_BOTS',
  'ATTACHMENTS_UNSUPPORTED',
  'EMPTY_TOPIC',
  'INSIDE_THREAD'
] as const
export type DiscussionNotStartedReason = (typeof DISCUSSION_NOT_STARTED_REASONS)[number]

export const DiscussionTriggerWire = lazyZodSchema(() =>
  z.object({
    version: z.number().int().optional(),
    status: z.string(),
    reason: z.string().nullable().optional(),
    discussion_id: z.string().nullable().optional(),
    revision: z.number().int().nullable().optional(),
    initiator_bot_id: z.string().nullable().optional(),
    peer_bot_id: z.string().nullable().optional(),
    peer_account_id: z.string().nullable().optional(),
    fallback: z.string().nullable().optional(),
    retryable: z.boolean().optional()
  })
)
export type DiscussionTriggerSnapshot = z.infer<typeof DiscussionTriggerWire>

export type DiscussionTriggerView = {
  status: 'opened' | 'held' | 'steered' | 'not_started'
  /** Null when it started, or when this build does not know the reason. */
  reason: DiscussionNotStartedReason | null
  discussionId: string | null
  initiatorBotId: string | null
  peerBotId: string | null
  peerAccountId: string | null
  retryable: boolean
}

export function discussionNotStartedReasonOf(
  value: string | null | undefined
): DiscussionNotStartedReason | null {
  return DISCUSSION_NOT_STARTED_REASONS.find((reason) => reason === value) ?? null
}

/** Reads a message's own top-level `discussion_trigger`; anything unreadable is no status at all. */
export function discussionTriggerOf(
  metadata: Record<string, unknown> | null | undefined
): DiscussionTriggerView | null {
  const parsed = DiscussionTriggerWire.safeParse(metadata?.discussion_trigger)
  return parsed.success ? toDiscussionTriggerView(parsed.data) : null
}

export function toDiscussionTriggerView(
  wire: DiscussionTriggerSnapshot
): DiscussionTriggerView | null {
  const { status } = wire
  if (
    status !== 'opened' &&
    status !== 'held' &&
    status !== 'steered' &&
    status !== 'not_started'
  ) {
    return null
  }
  return {
    status,
    reason: discussionNotStartedReasonOf(wire.reason),
    discussionId: wire.discussion_id ?? null,
    initiatorBotId: wire.initiator_bot_id ?? null,
    peerBotId: wire.peer_bot_id ?? null,
    peerAccountId: wire.peer_account_id ?? null,
    retryable: wire.retryable === true
  }
}

/** What a refused request says about its discussion. */
export type DiscussionRefusal = {
  discussionCode?: DiscussionErrorCode
  discussionReason?: DiscussionNotStartedReason
}
