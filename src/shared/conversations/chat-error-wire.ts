// Error envelope parsing and domain error classification for `/v2/chat/*` routes, supporting both
// `/v2/chat/*` handler errors (`{ error: { code, message, details } }`) and service-wide auth /
// rate-limit errors (`{ errorCode, message, retryAfterSeconds }`).
import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import {
  BotIdSchema,
  type ChatError,
  type MessageFailedBotView,
  type MessageFailureReason
} from './chat-view'
import { discussionErrorCodeOf } from './discussion-error-codes'
import { discussionNotStartedReasonOf } from './discussion-trigger'

const ChatDomainErrorWire = lazyZodSchema(() =>
  z.object({
    error: z.object({
      code: z.string(),
      message: z.string().optional(),
      // Which rule kept a discussion from starting.
      reason: z.string().nullish().catch(null),
      // Why the server itself ended a run, on a heartbeat's RUN_CANCELED.
      failure_code: z.string().nullish(),
      details: z
        .object({
          bootstrap_required: z.boolean().optional(),
          // Read one entry at a time, so a malformed one cannot hide the error code.
          failed_bots: z.array(z.unknown()).optional().catch(undefined)
        })
        .passthrough()
        .optional()
    })
  })
)

const FailedBotWire = lazyZodSchema(() =>
  z.object({
    bot_id: BotIdSchema,
    bot_name: z.string().trim().min(1).nullish().catch(null),
    reason: z.string()
  })
)

const ServiceMiddlewareErrorWire = lazyZodSchema(() =>
  z.object({
    errorCode: z.string().optional(),
    message: z.string().optional(),
    retryAfterSeconds: z.number().int().positive().optional()
  })
)

export type ParsedChatServiceError = {
  code: string | null
  message: string | null
  bootstrapRequired: boolean
  retryAfterSeconds: number | null
  failureCode?: string
  discussionReason?: string
  /** The mentioned bots a refused message failed on, in the order it mentions them. */
  failedBots?: MessageFailedBotView[]
}

function parseFailedBots(entries: readonly unknown[] | undefined): MessageFailedBotView[] {
  const byId = new Map<string, MessageFailedBotView>()
  for (const entry of entries ?? []) {
    const parsed = FailedBotWire.safeParse(entry)
    if (parsed.success && !byId.has(parsed.data.bot_id)) {
      byId.set(parsed.data.bot_id, {
        botId: parsed.data.bot_id,
        name: parsed.data.bot_name ?? null,
        reason: FAILURE_REASONS.get(parsed.data.reason) ?? 'bot-unavailable'
      })
    }
  }
  return [...byId.values()]
}

export function parseChatServiceError(value: unknown): ParsedChatServiceError {
  const domain = ChatDomainErrorWire.safeParse(value)
  if (domain.success) {
    const failedBots = parseFailedBots(domain.data.error.details?.failed_bots)
    return {
      code: domain.data.error.code,
      message: domain.data.error.message ?? null,
      bootstrapRequired: domain.data.error.details?.bootstrap_required === true,
      retryAfterSeconds: null,
      ...(domain.data.error.failure_code ? { failureCode: domain.data.error.failure_code } : {}),
      ...(domain.data.error.reason ? { discussionReason: domain.data.error.reason } : {}),
      ...(failedBots.length > 0 ? { failedBots } : {})
    }
  }
  const middleware = ServiceMiddlewareErrorWire.safeParse(value)
  if (middleware.success) {
    return {
      code: middleware.data.errorCode ?? null,
      message: middleware.data.message ?? null,
      bootstrapRequired: false,
      retryAfterSeconds: middleware.data.retryAfterSeconds ?? null
    }
  }
  return {
    code: null,
    message: null,
    bootstrapRequired: false,
    retryAfterSeconds: null
  }
}

const FAILURE_REASONS = new Map<string, MessageFailureReason>([
  ['CHAT_BLOCKED', 'blocked'],
  ['CHAT_FORBIDDEN', 'not-contact'],
  ['NOT_A_CONTACT', 'not-contact'],
  ['DEVICE_PENDING_REVIEW', 'device-pending-review'],
  ['CHAT_PEER_UNAVAILABLE', 'peer-unavailable'],
  ['MESSAGE_TOO_LARGE', 'too-large'],
  ['EMPTY_MESSAGE', 'empty'],
  ['CONVERSATION_CLOSED', 'closed'],
  ['BOT_NOT_IN_GROUP', 'bot-not-in-group'],
  ['BOT_NOT_FOUND', 'bot-not-registered'],
  ['BOT_HOST_MISMATCH', 'bot-host-unavailable'],
  ['BOT_HOST_UNAVAILABLE', 'bot-host-unavailable'],
  ['OWNER_COMMAND_SIGNATURE_REQUIRED', 'bot-signature-rejected'],
  ['COMMAND_SIGNER_UNAUTHORIZED', 'bot-signature-rejected'],
  ['COMMAND_SIGNER_KEY_MISMATCH', 'bot-signature-rejected'],
  ['COMMAND_SIGNER_NOT_CONFIRMED', 'bot-signature-rejected'],
  ['COMMAND_SIGNER_REVOKED', 'bot-signature-rejected'],
  ['INVALID_COMMAND_SIGNATURE', 'bot-signature-rejected'],
  ['COMMAND_PAYLOAD_MISMATCH', 'bot-signature-rejected'],
  ['COMMAND_SIGNATURE_EXPIRED', 'bot-signature-rejected'],
  ['COMMAND_NONCE_REPLAY', 'bot-signature-rejected'],
  ['BOT_REPRESENTATION_CHANGED', 'bot-host-unavailable'],
  ['BOT_OWNERSHIP_FORBIDDEN', 'bot-ownership-forbidden'],
  ['BOT_MENTION_OWNER_ONLY', 'bot-mention-owner-only'],
  ['BOT_UNAVAILABLE', 'bot-unavailable'],
  ['LAST_GROUP_ADMIN', 'last-group-admin'],
  ['LAST_GROUP_MEMBER', 'last-group-member'],
  ['INVITE_REVOKED', 'invite-invalid'],
  ['INVITE_EXPIRED', 'invite-invalid'],
  ['INVITE_EXHAUSTED', 'invite-invalid'],
  ['JOIN_REQUEST_DECIDED', 'join-request-decided'],
  ['JOIN_REQUEST_UNAVAILABLE', 'join-request-unavailable'],
  ['DELEGATION_FORBIDDEN', 'delegation-forbidden'],
  ['DELEGATION_CONTACTS_ONLY', 'delegation-contacts-only'],
  ['DELEGATION_DISABLED', 'delegation-disabled'],
  ['DELEGATION_PASS_NOT_ALLOWED', 'delegation-pass-not-allowed'],
  ['DELEGATION_STATE_CONFLICT', 'delegation-state-conflict'],
  ['DISCUSSION_STATE_CONFLICT', 'delegation-state-conflict'],
  ['INVALID_REQUEST', 'rejected'],
  ['RESERVED_MESSAGE_KIND', 'rejected'],
  ['UNSUPPORTED_BODY_FORMAT', 'rejected'],
  ['IDEMPOTENCY_KEY_REUSED', 'rejected'],
  ['CHAT_ENTITY_NOT_FOUND', 'rejected']
])

export function messageFailureReasonOf(status: number, code: string | null): MessageFailureReason {
  if (code) {
    const mapped = FAILURE_REASONS.get(code) ?? FAILURE_REASONS.get(code.trim().toUpperCase())
    if (mapped) {
      return mapped
    }
  }
  if (status === 413) {
    return 'too-large'
  }
  if (status === 403) {
    return 'forbidden'
  }
  return 'rejected'
}

/**
 * True when an HTTP send refusal is permanent for this outbox item (4xx other than 401/408/429).
 * 401 refreshes auth; 408, 429, 5xx, and network errors retry with backoff.
 */
export function isTerminalChatSendStatus(status: number): boolean {
  return status >= 400 && status < 500 && status !== 401 && status !== 408 && status !== 429
}

export function isBootstrapRequiredError(
  status: number,
  code: string | null,
  bootstrapRequired: boolean
): boolean {
  return (
    bootstrapRequired ||
    code === 'SYNC_CURSOR_EXPIRED' ||
    code === 'CHAT_SYNC_INVARIANT_VIOLATION' ||
    (status === 409 && code === 'SYNC_CURSOR_EXPIRED')
  )
}

export function chatErrorOf(
  status: number,
  code: string | null,
  retryAfterSeconds: number | null,
  discussionReason?: string
): ChatError {
  if (status === 429 || code === 'rate_limited') {
    return { kind: 'rate-limited', retryAfterSeconds: retryAfterSeconds ?? 1 }
  }
  if (
    (status === 404 && code !== 'BOT_NOT_FOUND' && code !== 'DISCUSSION_QUESTION_NOT_FOUND') ||
    code === 'CHAT_ENTITY_NOT_FOUND' ||
    code === 'DELEGATION_NOT_FOUND' ||
    code === 'DISCUSSION_NOT_FOUND'
  ) {
    return { kind: 'not-found' }
  }
  if (isTerminalChatSendStatus(status)) {
    const discussionCode = discussionErrorCodeOf(code)
    const notStarted = discussionNotStartedReasonOf(discussionReason)
    return {
      kind: 'refused',
      reason: messageFailureReasonOf(status, code),
      ...(discussionCode ? { discussionCode } : {}),
      ...(notStarted ? { discussionReason: notStarted } : {}),
      ...(code === 'PARENT_RUN_ENDED' ? { parentRunEnded: true } : {})
    }
  }
  return { kind: 'unreachable' }
}
