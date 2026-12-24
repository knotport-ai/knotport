// Snake-case HTTP request body builders for Phase 6a chat delegation routes (`docs/api-phase6.md`).
import { UuidStringSchema, type DelegationId, type ServerMessageId } from './chat-view'
import type { DelegationPurpose, DelegationState } from './delegation-state'
import { CreateDiscussionInputWire, type CreateDiscussionInput } from './discussion'
import {
  DelegationPurposeWire,
  DelegationSenderInputWire,
  DelegationTargetInputWire,
  type DelegationSenderInput,
  type DelegationTargetInput
} from './delegation-input-wire'

type ExpectedGuard = {
  expectedFromState?: DelegationState
  expectedVersion?: number
}

function expectedFields(guard?: ExpectedGuard): Record<string, unknown> {
  return {
    ...(guard?.expectedFromState !== undefined
      ? { expected_from_state: guard.expectedFromState }
      : {}),
    ...(guard?.expectedVersion !== undefined ? { expected_version: guard.expectedVersion } : {})
  }
}

export function createDelegationBody(args: {
  clientOperationId: string
  from?: DelegationSenderInput
  to: DelegationTargetInput
  purpose: DelegationPurpose
  subject: string
  details?: string
  passToOwner?: boolean
  replyToMessageId?: ServerMessageId | null
  parentDelegationId?: DelegationId | null
  /** The sending bot's own run and item this is part of. Older servers ignore both. */
  parentRunId?: string
  parentItemRef?: string
  discussion?: CreateDiscussionInput
}): Record<string, unknown> {
  return {
    client_operation_id: UuidStringSchema.parse(args.clientOperationId),
    ...(args.from ? { from: DelegationSenderInputWire.parse(args.from) } : {}),
    to: DelegationTargetInputWire.parse(args.to),
    purpose: DelegationPurposeWire.parse(args.purpose),
    subject: args.subject,
    ...(args.details !== undefined ? { details: args.details } : {}),
    ...(args.passToOwner !== undefined ? { pass_to_owner: args.passToOwner } : {}),
    ...(args.replyToMessageId !== undefined ? { reply_to_message_id: args.replyToMessageId } : {}),
    ...(args.parentDelegationId !== undefined
      ? { parent_delegation_id: args.parentDelegationId }
      : {}),
    ...(args.parentRunId ? { parent_run_id: args.parentRunId } : {}),
    ...(args.parentItemRef ? { parent_item_ref: args.parentItemRef } : {}),
    ...(args.discussion ? { discussion: CreateDiscussionInputWire.parse(args.discussion) } : {})
  }
}

export function acceptDelegationBody(
  clientOperationId: string,
  guard?: ExpectedGuard
): Record<string, unknown> {
  return {
    client_operation_id: UuidStringSchema.parse(clientOperationId),
    ...expectedFields(guard)
  }
}

export function askBackDelegationBody(
  clientOperationId: string,
  questionText: string,
  guard?: ExpectedGuard
): Record<string, unknown> {
  return {
    client_operation_id: UuidStringSchema.parse(clientOperationId),
    question_text: questionText,
    ...expectedFields(guard)
  }
}

export function answerDelegationBody(
  clientOperationId: string,
  answerText: string,
  guard?: ExpectedGuard
): Record<string, unknown> {
  return {
    client_operation_id: UuidStringSchema.parse(clientOperationId),
    answer_text: answerText,
    ...expectedFields(guard)
  }
}

export function commentDelegationBody(
  clientOperationId: string,
  text: string
): Record<string, unknown> {
  return { client_operation_id: UuidStringSchema.parse(clientOperationId), body: text }
}

export function completeDelegationBody(
  clientOperationId: string,
  args: { resultText?: string | null; resultAttachmentIds?: readonly string[] },
  guard?: ExpectedGuard
): Record<string, unknown> {
  return {
    client_operation_id: UuidStringSchema.parse(clientOperationId),
    ...(args.resultText !== undefined ? { result_text: args.resultText } : {}),
    ...(args.resultAttachmentIds && args.resultAttachmentIds.length > 0
      ? { result_attachment_ids: [...args.resultAttachmentIds] }
      : {}),
    ...expectedFields(guard)
  }
}

export function declineDelegationBody(
  clientOperationId: string,
  reason?: string | null,
  guard?: ExpectedGuard
): Record<string, unknown> {
  return {
    client_operation_id: UuidStringSchema.parse(clientOperationId),
    ...(reason !== undefined ? { reason } : {}),
    ...expectedFields(guard)
  }
}

export function passToPersonDelegationBody(
  clientOperationId: string,
  note?: string | null,
  guard?: ExpectedGuard
): Record<string, unknown> {
  return {
    client_operation_id: UuidStringSchema.parse(clientOperationId),
    ...(note !== undefined ? { note } : {}),
    ...expectedFields(guard)
  }
}

export function failDelegationBody(
  clientOperationId: string,
  reason?: string | null,
  guard?: ExpectedGuard
): Record<string, unknown> {
  return {
    client_operation_id: UuidStringSchema.parse(clientOperationId),
    ...(reason !== undefined ? { reason } : {}),
    ...expectedFields(guard)
  }
}

export function withdrawDelegationBody(
  clientOperationId: string,
  guard?: ExpectedGuard
): Record<string, unknown> {
  return {
    client_operation_id: UuidStringSchema.parse(clientOperationId),
    ...expectedFields(guard)
  }
}

/** `expectedVersion` here is the discussion's own version, not the delegation's. */
export function discussionControlBody(args: {
  clientOperationId: string
  expectedVersion?: number
}): Record<string, unknown> {
  return {
    client_operation_id: UuidStringSchema.parse(args.clientOperationId),
    ...(args.expectedVersion !== undefined ? { expected_version: args.expectedVersion } : {})
  }
}

/** Names the exact draft the owner read, so an approval can never land on other words. */
export function approveDiscussionBody(
  args: Parameters<typeof discussionControlBody>[0] & {
    finalDraftSha256?: string
    finalDraftVersion?: number
  }
): Record<string, unknown> {
  return {
    ...discussionControlBody(args),
    ...(args.finalDraftSha256 ? { final_draft_sha256: args.finalDraftSha256 } : {}),
    ...(args.finalDraftVersion !== undefined ? { final_draft_version: args.finalDraftVersion } : {})
  }
}

export function closeDiscussionBody(args: {
  clientOperationId: string
  expectedVersion?: number
  outcome: 'concluded' | 'stopped'
  resultText: string
}): Record<string, unknown> {
  return {
    ...discussionControlBody(args),
    outcome: args.outcome,
    result_text: args.resultText
  }
}
