// Wire schemas and parsers for Phase 5a Bot run leases, sanitized step progress,
// and realtime `agent_run.*` sync events (`docs/api-phase5.md`).
import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { DiscussionReportIdentityWire, DiscussionRunIdentityWire } from './discussion'
import { OriginChainWire, RunVersionWire } from './origin-chain-wire'
import { AccountIdSchema } from './people'
import {
  BotIdSchema,
  ConversationIdSchema,
  ServerMessageIdSchema,
  UuidStringSchema
} from './chat-view'

export const AgentRunStateWire = lazyZodSchema(() =>
  z.enum(['queued', 'offline', 'claimed', 'working', 'completed', 'quiet', 'failed', 'canceled'])
)
export type AgentRunState = z.infer<typeof AgentRunStateWire>

export const AgentRunTriggerKindWire = lazyZodSchema(() =>
  z.enum([
    'mention',
    'join_in',
    'delegation',
    'ucp_ask',
    'ucp_negotiation',
    'ucp_checkout',
    'ucp_checkout_approval'
  ])
)
export type AgentRunTriggerKind = z.infer<typeof AgentRunTriggerKindWire>

export const AgentRunFrozenIdentityWire = lazyZodSchema(() =>
  z.object({
    conversation_id: ConversationIdSchema,
    trigger_message_id: ServerMessageIdSchema,
    trigger_message_sequence: z.number().int().min(0),
    bot_id: BotIdSchema,
    owner_account_id: AccountIdSchema,
    requester_account_id: AccountIdSchema,
    requester_display_name: z.string().optional().default(''),
    is_owner_request: z.boolean(),
    is_requester_owner_contact: z.boolean().optional().default(false),
    trigger_kind: AgentRunTriggerKindWire,
    from_bot_id: BotIdSchema.nullable().optional(),
    joined_in: z.boolean().optional().default(false),
    ucp_resource_id: z.string().nullable().optional(),
    ucp_negotiation_id: z.string().nullable().optional(),
    ucp_checkout_id: z.string().nullable().optional(),
    requester_profile_uri: z.string().nullable().optional(),
    /** Set on every turn of a bot-to-bot discussion, whose trigger kind stays `delegation`. */
    discussion: DiscussionRunIdentityWire.nullable().optional(),
    /** Set instead of `discussion` when the opening bot reports to the chat how the discussion stands. */
    discussion_report: DiscussionReportIdentityWire.nullable().optional()
  })
)
export type AgentRunFrozenIdentity = z.infer<typeof AgentRunFrozenIdentityWire>

function normalizeSignedAtUnixSecs(raw: unknown): number | undefined {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.trunc(raw)
  }
  if (typeof raw === 'string' && raw.trim()) {
    const ms = Date.parse(raw)
    if (Number.isFinite(ms)) {
      return Math.trunc(ms / 1000)
    }
  }
  return undefined
}

function normalizeOwnerCommandSignatureInput(value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return value
  }
  const obj = value as Record<string, unknown>
  const signedAt = obj.signed_at ?? obj.signedAt
  const signedAtUnixSecs =
    normalizeSignedAtUnixSecs(obj.signed_at_unix_secs ?? obj.signedAtUnixSecs) ??
    normalizeSignedAtUnixSecs(signedAt)
  return {
    ...obj,
    signer_device_id: obj.signer_device_id ?? obj.signerDeviceId,
    signer_ed25519_pub: obj.signer_ed25519_pub ?? obj.signerEd25519Pub,
    signed_payload: obj.signed_payload ?? obj.signedPayload,
    signed_at: signedAt,
    signed_at_unix_secs: signedAtUnixSecs,
    verified_by_server: obj.verified_by_server ?? obj.verifiedByServer
  }
}

export const OwnerCommandSignatureWire = lazyZodSchema(() =>
  z.preprocess(
    normalizeOwnerCommandSignatureInput,
    z.object({
      version: z.string().optional().default('knotport-owner-cmd/v1'),
      account_id: z.string().min(1).optional(),
      signer_device_id: z.string().min(1),
      signer_ed25519_pub: z.string().min(1).optional(),
      conversation_id: z.string().min(1).optional(),
      bot_id: z.string().min(1).optional(),
      signed_payload: z.string().optional(),
      signed_at: z.union([z.number().int(), z.string()]).optional(),
      signed_at_unix_secs: z.number().int(),
      nonce: z.string().min(1),
      payload_sha256: z.string().min(1).optional().nullable(),
      signature: z.string().min(1),
      verified_by_server: z.boolean().optional()
    })
  )
)
export type OwnerCommandSignatureSnapshot = z.infer<typeof OwnerCommandSignatureWire>

export const AgentRunSnapshotWire = lazyZodSchema(() =>
  z.object({
    run_id: UuidStringSchema,
    version: RunVersionWire,
    origin_chain: OriginChainWire,
    conversation_id: ConversationIdSchema,
    trigger_message_id: ServerMessageIdSchema,
    delegation_id: UuidStringSchema.nullable().optional().default(null),
    resource_id: z.string().nullable().optional(),
    negotiation_id: z.string().nullable().optional(),
    checkout_id: z.string().nullable().optional(),
    bot_id: BotIdSchema,
    owner_account_id: AccountIdSchema,
    requester_account_id: AccountIdSchema,
    trigger_kind: AgentRunTriggerKindWire,
    frozen_identity: AgentRunFrozenIdentityWire,
    owner_command_signature: OwnerCommandSignatureWire.nullable().optional(),
    state: AgentRunStateWire,
    claimed_device_id: z.string().nullable().optional().default(null),
    lease_expires_at: z.string().nullable().optional().default(null),
    lease_attempts: z.number().int().min(0).optional().default(0),
    current_step_label: z.string().nullable().optional().default(null),
    reply_message_id: ServerMessageIdSchema.nullable().optional().default(null),
    failure_code: z.string().nullable().optional().default(null),
    cancel_code: z.string().nullish(),
    offline_notified_at: z.string().nullable().optional().default(null),
    started_at: z.string().nullable().optional().default(null),
    completed_at: z.string().nullable().optional().default(null),
    created_at: z.string()
  })
)
export type AgentRunSnapshot = z.infer<typeof AgentRunSnapshotWire>

export const ClaimedAgentRunSnapshotWire = lazyZodSchema(() =>
  z.object({
    run_id: UuidStringSchema,
    version: RunVersionWire,
    origin_chain: OriginChainWire,
    conversation_id: ConversationIdSchema,
    trigger_message_id: ServerMessageIdSchema,
    delegation_id: UuidStringSchema.nullable().optional().default(null),
    resource_id: z.string().nullable().optional(),
    negotiation_id: z.string().nullable().optional(),
    checkout_id: z.string().nullable().optional(),
    bot_id: BotIdSchema,
    owner_account_id: AccountIdSchema,
    requester_account_id: AccountIdSchema,
    trigger_kind: AgentRunTriggerKindWire,
    frozen_identity: AgentRunFrozenIdentityWire,
    owner_command_signature: OwnerCommandSignatureWire.nullable().optional(),
    state: AgentRunStateWire,
    claimed_device_id: z.string().min(1),
    lease_token: UuidStringSchema,
    lease_expires_at: z.string(),
    lease_attempts: z.number().int().min(1),
    /** Read by `readSharedChatTurnContext`, which knows its versions. */
    context_contract: z.unknown().optional(),
    current_step_label: z.string().nullable().optional().default(null),
    started_at: z.string().nullable().optional().default(null),
    created_at: z.string()
  })
)
export type ClaimedAgentRunSnapshot = z.infer<typeof ClaimedAgentRunSnapshotWire>

export const AgentRunQueuedPayloadWire = lazyZodSchema(() =>
  z.object({
    run_id: UuidStringSchema,
    version: RunVersionWire,
    conversation_id: ConversationIdSchema,
    trigger_message_id: ServerMessageIdSchema,
    delegation_id: UuidStringSchema.nullable().optional().default(null),
    resource_id: z.string().nullable().optional(),
    negotiation_id: z.string().nullable().optional(),
    checkout_id: z.string().nullable().optional(),
    bot_id: BotIdSchema,
    owner_account_id: AccountIdSchema,
    requester_account_id: AccountIdSchema,
    trigger_kind: AgentRunTriggerKindWire,
    state: AgentRunStateWire.optional().default('queued'),
    created_at: z.string()
  })
)
export type AgentRunQueuedPayload = z.infer<typeof AgentRunQueuedPayloadWire>

export const AgentRunProgressPayloadWire = lazyZodSchema(() =>
  z.object({
    run_id: UuidStringSchema,
    version: RunVersionWire,
    conversation_id: ConversationIdSchema,
    bot_id: BotIdSchema,
    owner_account_id: AccountIdSchema,
    trigger_message_id: ServerMessageIdSchema.nullable().optional().default(null),
    delegation_id: UuidStringSchema.nullable().optional().default(null),
    state: AgentRunStateWire,
    started_at: z.string().nullable().optional().default(null),
    step_label: z.string().nullable().optional().default(null),
    lease_expires_at: z.string().nullable().optional().default(null)
  })
)
export type AgentRunProgressPayload = z.infer<typeof AgentRunProgressPayloadWire>

/** The step a run reports while its bot's owner has yet to allow what it needs. */
export const OWNER_APPROVAL_STEP_LABEL = 'Waiting for owner approval'

export const BOT_REPLY_PUBLISH_FAILED = 'BOT_REPLY_PUBLISH_FAILED'

export const AgentRunCompletedPayloadWire = lazyZodSchema(() =>
  z.object({
    run_id: UuidStringSchema,
    version: RunVersionWire,
    conversation_id: ConversationIdSchema,
    bot_id: BotIdSchema,
    owner_account_id: AccountIdSchema,
    trigger_message_id: ServerMessageIdSchema.nullable().optional().default(null),
    delegation_id: UuidStringSchema.nullable().optional().default(null),
    outcome: z.enum(['completed', 'quiet', 'failed']),
    reply_message_id: ServerMessageIdSchema.nullable().optional().default(null),
    failure_code: z.string().nullable().optional().default(null),
    completed_at: z.string().nullable().optional().default(null)
  })
)
export type AgentRunCompletedPayload = z.infer<typeof AgentRunCompletedPayloadWire>

export const AgentRunOfflinePayloadWire = lazyZodSchema(() =>
  z.object({
    run_id: UuidStringSchema,
    version: RunVersionWire,
    conversation_id: ConversationIdSchema,
    bot_id: BotIdSchema,
    owner_account_id: AccountIdSchema,
    trigger_message_id: ServerMessageIdSchema.nullable().optional().default(null),
    delegation_id: UuidStringSchema.nullable().optional().default(null)
  })
)
export type AgentRunOfflinePayload = z.infer<typeof AgentRunOfflinePayloadWire>

export const AgentRunCanceledPayloadWire = lazyZodSchema(() =>
  z.object({
    run_id: UuidStringSchema,
    version: RunVersionWire,
    conversation_id: ConversationIdSchema,
    bot_id: BotIdSchema,
    owner_account_id: AccountIdSchema,
    trigger_message_id: ServerMessageIdSchema.nullable().optional().default(null),
    delegation_id: UuidStringSchema.nullable().optional().default(null),
    canceled_by_account_id: AccountIdSchema.nullable().optional().default(null),
    /** Why it was canceled. Older servers send none, and newer ones may send codes not known here. */
    cancel_code: z.string().nullish(),
    canceled_at: z.string().nullable().optional().default(null)
  })
)
export type AgentRunCanceledPayload = z.infer<typeof AgentRunCanceledPayloadWire>

/** One entry of a conversation's open runs. Unlike a run snapshot it names its state `status`. */
export const ActiveAgentRunListEntryWire = lazyZodSchema(() =>
  z.object({
    run_id: UuidStringSchema,
    version: RunVersionWire,
    conversation_id: ConversationIdSchema,
    trigger_message_id: ServerMessageIdSchema,
    delegation_id: UuidStringSchema.nullable().optional().default(null),
    bot_id: BotIdSchema,
    owner_account_id: AccountIdSchema,
    requester_account_id: AccountIdSchema,
    trigger_kind: z.string(),
    status: z.enum(['queued', 'offline', 'claimed', 'working']),
    step_label: z.string().nullable().optional().default(null),
    lease_expires_at: z.string().nullable().optional().default(null),
    deadline_at: z.string().nullable().optional().default(null),
    started_at: z.string().nullable().optional().default(null),
    created_at: z.string(),
    updated_at: z.string().nullable().optional().default(null),
    queue_order: z.number().int().nullable().optional().default(null)
  })
)
export type ActiveAgentRunListEntry = z.infer<typeof ActiveAgentRunListEntryWire>

const ActiveAgentRunsResponseWire = lazyZodSchema(() =>
  z.object({ runs: z.array(ActiveAgentRunListEntryWire) })
)

export const parseActiveAgentRunsResponse = (v: unknown): ActiveAgentRunListEntry[] =>
  ActiveAgentRunsResponseWire.parse(v).runs

const PendingAgentRunsResponseWire = lazyZodSchema(() =>
  z.object({ runs: z.array(AgentRunSnapshotWire) })
)
const ClaimedAgentRunResponseWire = lazyZodSchema(() =>
  z.object({ run: ClaimedAgentRunSnapshotWire })
)
const AgentRunResponseWire = lazyZodSchema(() => z.object({ run: AgentRunSnapshotWire }))

export const parsePendingAgentRunsResponse = (v: unknown): AgentRunSnapshot[] =>
  PendingAgentRunsResponseWire.parse(v).runs

export const parseClaimedAgentRunResponse = (v: unknown): ClaimedAgentRunSnapshot =>
  ClaimedAgentRunResponseWire.parse(v).run

export const parseAgentRunResponse = (v: unknown): AgentRunSnapshot =>
  AgentRunResponseWire.parse(v).run
