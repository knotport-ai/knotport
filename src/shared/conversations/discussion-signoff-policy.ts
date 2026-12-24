// Whether an owner has to click before a discussion's final draft counts for them. It decides nothing
// about what a bot may do on this computer, which is its owner's permission setting.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const DISCUSSION_SIGNOFF_TIERS = [
  'ask_every_time',
  'ask_on_key_actions',
  'full_access'
] as const
export type DiscussionSignoffTier = (typeof DISCUSSION_SIGNOFF_TIERS)[number]
export type DiscussionSignoffSource = 'conversation' | 'pair' | 'default'
export type DiscussionSignoffScope = 'pair' | 'conversation'

const PolicyWire = lazyZodSchema(() =>
  z.object({
    policy_id: z.string(),
    bot_id: z.string(),
    peer_account_id: z.string(),
    conversation_id: z.string().nullable().optional(),
    tier: z.string(),
    version: z.number().int(),
    created_at: z.string().nullable().optional(),
    updated_at: z.string().nullable().optional()
  })
)
const EffectiveWire = lazyZodSchema(() => z.object({ tier: z.string(), source: z.string() }))

export type DiscussionSignoffPolicyView = {
  id: string
  botId: string
  peerAccountId: string
  conversationId: string | null
  tier: DiscussionSignoffTier
  version: number
}

export type DiscussionSignoffView = { tier: DiscussionSignoffTier; source: DiscussionSignoffSource }

export type DiscussionSignoffChange = {
  effective: DiscussionSignoffView
  policy: DiscussionSignoffPolicyView | null
  /** Discussions that were waiting for this owner and that the change confirmed or closed at once. */
  applied: { delegationId: string; result: 'confirmed' | 'agreed' }[]
}

/** An unknown tier reads as the one that always asks. */
export function discussionSignoffTierOf(value: unknown): DiscussionSignoffTier {
  return DISCUSSION_SIGNOFF_TIERS.find((tier) => tier === value) ?? 'ask_every_time'
}

export function toDiscussionSignoffView(wire: {
  tier: string
  source: string
}): DiscussionSignoffView {
  return {
    tier: discussionSignoffTierOf(wire.tier),
    source: wire.source === 'conversation' || wire.source === 'pair' ? wire.source : 'default'
  }
}

function policyView(wire: z.infer<typeof PolicyWire>): DiscussionSignoffPolicyView {
  return {
    id: wire.policy_id,
    botId: wire.bot_id,
    peerAccountId: wire.peer_account_id,
    conversationId: wire.conversation_id ?? null,
    tier: discussionSignoffTierOf(wire.tier),
    version: wire.version
  }
}

const ListWire = lazyZodSchema(() => z.object({ policies: z.array(PolicyWire) }))
export const parseListSignoffPolicies = (value: unknown): DiscussionSignoffPolicyView[] =>
  ListWire.parse(value).policies.map(policyView)

export const parseEffectiveSignoff = (value: unknown): DiscussionSignoffView =>
  toDiscussionSignoffView(EffectiveWire.parse(value))

const PutWire = lazyZodSchema(() =>
  z.object({
    policy: PolicyWire.nullable().optional(),
    effective: EffectiveWire,
    applied: z.array(z.object({ delegation_id: z.string(), result: z.string() })).default([])
  })
)
/** Reads both a PUT and a DELETE answer; a DELETE names no policy and applies nothing. */
export function parseSignoffChange(value: unknown): DiscussionSignoffChange {
  const wire = PutWire.parse(value)
  return {
    effective: toDiscussionSignoffView(wire.effective),
    policy: wire.policy ? policyView(wire.policy) : null,
    applied: wire.applied.map(({ delegation_id, result }) => ({
      delegationId: delegation_id,
      result: result === 'agreed' ? 'agreed' : 'confirmed'
    }))
  }
}
