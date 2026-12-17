// Shared types, schemas, and IPC channels for account-isolated Group/People Private Copilot.
import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import {
  BotIdSchema,
  ConversationIdSchema,
  type BotId,
  type ClientMessageId,
  type ConversationId,
  type MessageView,
  type ServerMessageId
} from './chat-view'
import { AccountIdSchema, type AccountId } from './people'

export type PrivateCopilotConversationKind = 'group' | 'direct'
export type PrivateCopilotSuggestionStatus = 'pending' | 'saved' | 'delegated' | 'dismissed'
export type PrivateCopilotTaskStatus = 'planned' | 'working' | 'done' | 'canceled'
export type PrivateCopilotLimitState =
  | 'ok'
  | 'rate_limited'
  | 'concurrency_limited'
  | 'daily_limited'

export type PrivateCopilotConversationConfig = {
  conversationId: ConversationId
  enabled: boolean
  paused: boolean
  preferredBotId: BotId | null
  enabledAtSequence: number
  enabledAtMs: number | null
  updatedAtMs: number
}

export type PrivateCopilotSuggestion = {
  id: string
  conversationId: ConversationId
  conversationKind: PrivateCopilotConversationKind
  sourceMessageKey: string
  sourceServerId: ServerMessageId | null
  sourceClientId: ClientMessageId
  sourceServerSeq: number | null
  sourceSenderId: AccountId
  sourceSenderName: string
  sourceExcerpt: string
  sourceLink: string
  title: string
  summary: string
  evidence: string
  suggestedScope: string
  draftReply: string | null
  status: PrivateCopilotSuggestionStatus
  estimatedCostMicroUsd: number
  createdAtMs: number
  updatedAtMs: number
}

export type PrivateCopilotTask = {
  id: string
  conversationId: ConversationId
  conversationKind: PrivateCopilotConversationKind
  suggestionId: string | null
  sourceMessageKey: string
  sourceLink: string
  sourceClientId: ClientMessageId | null
  botItemUid: string
  targetBotId: string
  targetBotName: string
  delegatedSessionId: string | null
  providerAgent: string | null
  providerModel: string | null
  title: string
  scope: string
  status: PrivateCopilotTaskStatus
  progressNote: string | null
  resultSummary: string | null
  createdAtMs: number
  updatedAtMs: number
}

export type PrivateCopilotNotification = {
  id: string
  conversationId: ConversationId
  kind: 'suggestion' | 'task_update' | 'task_done'
  title: string
  body: string
  sourceLink: string
  createdAtMs: number
  readAtMs: number | null
}

export type PrivateCopilotConversationSnapshot = {
  accountId: AccountId
  conversationId: ConversationId
  config: PrivateCopilotConversationConfig
  suggestions: readonly PrivateCopilotSuggestion[]
  tasks: readonly PrivateCopilotTask[]
  notifications: readonly PrivateCopilotNotification[]
  activeEvaluations: number
  limitState: PrivateCopilotLimitState
  dailyEvaluationCount: number
  dailyEvaluationLimit: number
}

export type PrivateCopilotSnapshot =
  | { status: 'off' }
  | {
      status: 'ready'
      accountId: AccountId
      conversations: Readonly<Record<string, PrivateCopilotConversationSnapshot>>
      revision: number
    }

export type PrivateCopilotChangedEvent = {
  snapshot: PrivateCopilotSnapshot
  touchedConversationIds: readonly ConversationId[]
}

export const PRIVATE_COPILOT_CHANGED_CHANNEL = 'chat:private-copilot:changed'

export const PRIVATE_COPILOT_IPC_CHANNELS = {
  snapshot: 'chat:private-copilot:snapshot',
  setConfig: 'chat:private-copilot:set-config',
  dismissSuggestion: 'chat:private-copilot:dismiss-suggestion',
  dismissAllSuggestions: 'chat:private-copilot:dismiss-all-suggestions',
  saveTask: 'chat:private-copilot:save-task',
  delegateTask: 'chat:private-copilot:delegate-task',
  cancelTask: 'chat:private-copilot:cancel-task',
  markNotificationsRead: 'chat:private-copilot:mark-notifications-read'
} as const

export const PrivateCopilotSetConfigArgs = lazyZodSchema(() =>
  z.object({
    expectedAccountId: AccountIdSchema.optional(),
    conversationId: ConversationIdSchema,
    enabled: z.boolean().optional(),
    paused: z.boolean().optional(),
    preferredBotId: BotIdSchema.nullable().optional()
  })
)

export const PrivateCopilotDismissArgs = lazyZodSchema(() =>
  z.object({
    expectedAccountId: AccountIdSchema.optional(),
    conversationId: ConversationIdSchema,
    suggestionId: z.string().trim().min(1).max(128)
  })
)

export const PrivateCopilotDismissAllArgs = lazyZodSchema(() =>
  z.object({
    expectedAccountId: AccountIdSchema.optional(),
    conversationId: ConversationIdSchema
  })
)

export const PrivateCopilotSaveTaskArgs = lazyZodSchema(() =>
  z.object({
    expectedAccountId: AccountIdSchema.optional(),
    conversationId: ConversationIdSchema,
    suggestionId: z.string().trim().min(1).max(128),
    title: z.string().trim().min(1).max(200).optional(),
    scope: z.string().trim().min(1).max(2400).optional(),
    botId: BotIdSchema.optional()
  })
)

export const PrivateCopilotDelegateTaskArgs = lazyZodSchema(() =>
  z.object({
    expectedAccountId: AccountIdSchema.optional(),
    conversationId: ConversationIdSchema,
    suggestionId: z.string().trim().min(1).max(128),
    targetBotId: BotIdSchema,
    scope: z.string().trim().min(1).max(2400),
    activeModel: z.string().min(1).max(600).nullable().optional()
  })
)

export const PrivateCopilotCancelTaskArgs = lazyZodSchema(() =>
  z.object({
    expectedAccountId: AccountIdSchema.optional(),
    conversationId: ConversationIdSchema,
    taskId: z.string().trim().min(1).max(128),
    reason: z.string().trim().max(240).optional()
  })
)

export const PrivateCopilotMarkNotificationsReadArgs = lazyZodSchema(() =>
  z.object({
    expectedAccountId: AccountIdSchema.optional(),
    conversationId: ConversationIdSchema
  })
)

export function canonicalSourceMessageKey(
  message: Pick<MessageView, 'serverId' | 'clientId'>
): string {
  return message.serverId ? `srv:${message.serverId}` : `cli:${message.clientId}`
}

export function buildPrivateCopilotSourceLink(
  kind: PrivateCopilotConversationKind,
  conversationId: ConversationId,
  messageKey: string
): string {
  return `knotport://people/${kind}/${conversationId}/message/${encodeURIComponent(messageKey)}`
}

export function defaultPrivateCopilotConfig(
  conversationId: ConversationId
): PrivateCopilotConversationConfig {
  return {
    conversationId,
    enabled: false,
    paused: false,
    preferredBotId: null,
    enabledAtSequence: 0,
    enabledAtMs: null,
    updatedAtMs: 0
  }
}
