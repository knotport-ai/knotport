// Zod wire codecs and view projections for Phase 6a chat delegations (`docs/api-phase6.md`).
// Every wire field uses `snake_case` matching `knotport-server/src/delegations/models.rs`.
import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { AccountIdSchema, type AccountId } from './people'
import {
  BotIdSchema,
  ConversationIdSchema,
  DelegationIdSchema,
  ServerMessageIdSchema,
  UuidStringSchema,
  type BotId,
  type ConversationId,
  type DelegationId,
  type ServerMessageId
} from './chat-view'
import { OriginChainWire } from './origin-chain-wire'
import { MessageSnapshotWire, type MessageSnapshot } from './chat-core-wire'
import {
  isOpenDelegationState,
  type DelegationEventKind,
  type DelegationParticipantKind,
  type DelegationPurpose,
  type DelegationResumeState,
  type DelegationState
} from './delegation-state'
import {
  DELEGATION_MAX_SUBJECT_CHARS,
  DelegationParticipantKindWire,
  DelegationPurposeWire,
  DelegationStateWire,
  DelegationResumeStateWire,
  DelegationEventKindWire
} from './delegation-input-wire'
import { DelegationCommentWire, type DelegationCommentView } from './delegation-comment'
import {
  DiscussionSnapshotWire,
  toDiscussionView,
  type DiscussionSteeringView,
  type DiscussionView
} from './discussion'
export {
  DELEGATION_MAX_SUBJECT_CHARS,
  DELEGATION_MAX_DETAILS_BYTES,
  DELEGATION_MAX_TEXT_FIELD_BYTES,
  DELEGATION_MAX_REASON_BYTES,
  DELEGATION_MAX_ATTACHMENTS,
  DelegationParticipantKindWire,
  DelegationPurposeWire,
  DelegationStateWire,
  DelegationResumeStateWire,
  DelegationEventKindWire,
  DelegationSenderInputWire,
  type DelegationSenderInput,
  DelegationTargetInputWire,
  type DelegationTargetInput
} from './delegation-input-wire'

export type { DelegationPurpose, DelegationState }
export * from './delegation-wire-requests'

export const DelegationSnapshotWire = lazyZodSchema(() =>
  z.object({
    delegation_id: DelegationIdSchema,
    conversation_id: ConversationIdSchema,
    origin_message_id: ServerMessageIdSchema,
    parent_delegation_id: DelegationIdSchema.nullable().optional(),
    origin_chain: OriginChainWire,
    client_operation_id: UuidStringSchema,
    from_kind: DelegationParticipantKindWire,
    from_account_id: AccountIdSchema,
    from_bot_id: BotIdSchema.nullable(),
    to_kind: DelegationParticipantKindWire,
    to_account_id: AccountIdSchema,
    to_bot_id: BotIdSchema.nullable(),
    passed_from_bot_id: BotIdSchema.nullable(),
    purpose: DelegationPurposeWire,
    subject: z.string().min(1).max(DELEGATION_MAX_SUBJECT_CHARS),
    details: z.string(),
    pass_to_owner: z.boolean(),
    state: DelegationStateWire,
    resume_to: DelegationResumeStateWire.nullable(),
    question_text: z.string().nullable(),
    question_asker_kind: DelegationParticipantKindWire.nullable(),
    question_asker_id: z.string().nullable(),
    result_text: z.string().nullable(),
    result_attachment_ids: z.array(z.string()).default([]),
    decline_reason: z.string().nullable(),
    version: z.number().int().min(1),
    created_at: z.string(),
    updated_at: z.string(),
    settled_at: z.string().nullable(),
    /** Its place among the chat's delegations. An older service does not count them. */
    item_number: z.number().int().min(1).nullable().optional(),
    /** Only where one delegation is read by itself; absent says nothing about whether there are any. */
    comments: z.array(DelegationCommentWire).nullable().optional(),
    /** Present when this delegation carries a bounded bot-to-bot discussion. */
    discussion: DiscussionSnapshotWire.nullable().optional()
  })
)
export type DelegationSnapshot = z.infer<typeof DelegationSnapshotWire>

export const DelegationEventSnapshotWire = lazyZodSchema(() =>
  z.object({
    event_id: UuidStringSchema,
    delegation_id: DelegationIdSchema,
    client_operation_id: UuidStringSchema,
    actor_kind: DelegationParticipantKindWire,
    actor_account_id: AccountIdSchema,
    actor_bot_id: BotIdSchema.nullable(),
    event_kind: DelegationEventKindWire,
    from_state: DelegationStateWire.nullable(),
    to_state: DelegationStateWire,
    payload: z.record(z.string(), z.unknown()).default({}),
    created_at: z.string()
  })
)
export type DelegationEventSnapshot = z.infer<typeof DelegationEventSnapshotWire>

export const CreateDelegationResponseWire = lazyZodSchema(() =>
  z.object({
    delegation: DelegationSnapshotWire,
    message: MessageSnapshotWire,
    event: DelegationEventSnapshotWire,
    run_id: UuidStringSchema.optional()
  })
)
export type CreateDelegationResponse = {
  delegation: DelegationSnapshot
  message: MessageSnapshot
  event: DelegationEventSnapshot
  run_id?: string
}

export const DelegationMutationResponseWire = lazyZodSchema(() =>
  z.object({
    delegation: DelegationSnapshotWire,
    event: DelegationEventSnapshotWire
  })
)
export type DelegationMutationResponse = z.infer<typeof DelegationMutationResponseWire>

/** Discussion controls answer with the delegation alone; their history is a ledger of its own. */
export const DiscussionMutationResponseWire = lazyZodSchema(() =>
  z.object({ delegation: DelegationSnapshotWire })
)
export type DiscussionMutationResponse = z.infer<typeof DiscussionMutationResponseWire>

export const GetDelegationResponseWire = lazyZodSchema(() =>
  z.object({
    delegation: DelegationSnapshotWire,
    events: z.array(DelegationEventSnapshotWire)
  })
)
export type GetDelegationResponse = z.infer<typeof GetDelegationResponseWire>

export const ListDelegationsResponseWire = lazyZodSchema(() =>
  z.object({
    delegations: z.array(DelegationSnapshotWire)
  })
)
export type ListDelegationsResponse = z.infer<typeof ListDelegationsResponseWire>

export const DelegationSyncEventPayloadWire = lazyZodSchema(() =>
  z.object({
    delegation: DelegationSnapshotWire,
    event: DelegationEventSnapshotWire
  })
)
export type DelegationSyncEventPayload = z.infer<typeof DelegationSyncEventPayloadWire>

export type DelegationView = {
  id: DelegationId
  conversationId: ConversationId
  originMessageId: ServerMessageId
  parentDelegationId?: DelegationId | null
  clientOperationId: string
  fromKind: DelegationParticipantKind
  fromAccountId: AccountId
  fromBotId: BotId | null
  toKind: DelegationParticipantKind
  toAccountId: AccountId
  toBotId: BotId | null
  passedFromBotId: BotId | null
  purpose: DelegationPurpose
  subject: string
  details: string
  passToOwner: boolean
  state: DelegationState
  resumeTo: DelegationResumeState | null
  questionText: string | null
  questionAskerKind: DelegationParticipantKind | null
  questionAskerId: string | null
  resultText: string | null
  resultAttachmentIds: string[]
  declineReason: string | null
  version: number
  createdAt: string
  updatedAt: string
  settledAt: string | null
  itemNumber?: number
  discussion?: DiscussionView | null
}

export type DelegationEventView = {
  id: string
  delegationId: DelegationId
  clientOperationId: string
  actorKind: DelegationParticipantKind
  actorAccountId: AccountId
  actorBotId: BotId | null
  eventKind: DelegationEventKind
  fromState: DelegationState | null
  toState: DelegationState
  payload: Record<string, unknown>
  createdAt: string
}

/** One delegation read by itself, with what people wrote about it. */
export type DelegationDetailView = {
  delegation: DelegationView
  events: DelegationEventView[]
  steering: DiscussionSteeringView[]
  comments: DelegationCommentView[]
}

export function projectDelegationSnapshot(snapshot: DelegationSnapshot): DelegationView {
  return {
    id: snapshot.delegation_id,
    conversationId: snapshot.conversation_id,
    originMessageId: snapshot.origin_message_id,
    ...(snapshot.parent_delegation_id !== undefined
      ? { parentDelegationId: snapshot.parent_delegation_id }
      : {}),
    clientOperationId: snapshot.client_operation_id,
    fromKind: snapshot.from_kind,
    fromAccountId: snapshot.from_account_id,
    fromBotId: snapshot.from_bot_id,
    toKind: snapshot.to_kind,
    toAccountId: snapshot.to_account_id,
    toBotId: snapshot.to_bot_id,
    passedFromBotId: snapshot.passed_from_bot_id,
    purpose: snapshot.purpose,
    subject: snapshot.subject,
    details: snapshot.details,
    passToOwner: snapshot.pass_to_owner,
    state: snapshot.state,
    resumeTo: snapshot.resume_to,
    questionText: snapshot.question_text,
    questionAskerKind: snapshot.question_asker_kind,
    questionAskerId: snapshot.question_asker_id,
    resultText: snapshot.result_text,
    resultAttachmentIds: [...snapshot.result_attachment_ids],
    declineReason: snapshot.decline_reason,
    version: snapshot.version,
    createdAt: snapshot.created_at,
    updatedAt: snapshot.updated_at,
    settledAt: snapshot.settled_at,
    ...(snapshot.item_number ? { itemNumber: snapshot.item_number } : {}),
    ...(snapshot.discussion
      ? {
          discussion: toDiscussionView(snapshot.discussion, isOpenDelegationState(snapshot.state))
        }
      : {})
  }
}

export function projectDelegationEventSnapshot(
  snapshot: DelegationEventSnapshot
): DelegationEventView {
  return {
    id: snapshot.event_id,
    delegationId: snapshot.delegation_id,
    clientOperationId: snapshot.client_operation_id,
    actorKind: snapshot.actor_kind,
    actorAccountId: snapshot.actor_account_id,
    actorBotId: snapshot.actor_bot_id,
    eventKind: snapshot.event_kind,
    fromState: snapshot.from_state,
    toState: snapshot.to_state,
    payload: snapshot.payload,
    createdAt: snapshot.created_at
  }
}

export const parseCreateDelegationResponse = (v: unknown): CreateDelegationResponse =>
  CreateDelegationResponseWire.parse(v)
export const parseDelegationMutationResponse = (v: unknown): DelegationMutationResponse =>
  DelegationMutationResponseWire.parse(v)
export const parseDiscussionMutationResponse = (v: unknown): DiscussionMutationResponse =>
  DiscussionMutationResponseWire.parse(v)
export const parseGetDelegationResponse = (v: unknown): GetDelegationResponse =>
  GetDelegationResponseWire.parse(v)
export const parseListDelegationsResponse = (v: unknown): DelegationSnapshot[] =>
  ListDelegationsResponseWire.parse(v).delegations
