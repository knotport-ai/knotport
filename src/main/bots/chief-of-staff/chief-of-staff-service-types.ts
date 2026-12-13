import type { Bot } from '../../../shared/bot-types'
import type { BotItemStatus } from '../../../shared/bots/bot-items'
import type {
  ChiefOfStaffDenialReason,
  ChiefOfStaffScope
} from '../../../shared/bots/chief-of-staff-policy'
import type {
  ChiefOfStaffBotRuntimeStatus,
  ChiefOfStaffQuestionSummary
} from '../../../shared/bots/chief-of-staff-types'
import type {
  ContextConnectionSummary,
  ContextConnectorId,
  ContextItem,
  WriteApprovalRequest
} from '../../../shared/context-adapters/types'
import type { ChiefOfStaffStore } from './chief-of-staff-store'

export class ChiefOfStaffAuthorizationError extends Error {
  readonly code = 'forbidden' as const
  readonly reason: ChiefOfStaffDenialReason

  constructor(reason: ChiefOfStaffDenialReason, scope: ChiefOfStaffScope) {
    super(denialMessage(reason, scope))
    this.name = 'ChiefOfStaffAuthorizationError'
    this.reason = reason
  }
}

export class ChiefOfStaffValidationError extends Error {
  readonly code = 'invalid_argument' as const

  constructor(message: string) {
    super(message)
    this.name = 'ChiefOfStaffValidationError'
  }
}

function denialMessage(reason: ChiefOfStaffDenialReason, scope: ChiefOfStaffScope): string {
  switch (reason) {
    case 'missing_bot':
      return 'Chief of Staff bot not found.'
    case 'untrusted_caller':
      return 'Chief of Staff access is restricted to verified host-owner contexts.'
    case 'chief_of_staff_disabled':
      return 'This bot does not have Chief of Staff access enabled.'
    case 'scope_denied':
      return `Chief of Staff scope "${scope}" is disabled for this bot.`
  }
}

export type RawBotItemSnapshot = {
  uid: string
  number: number
  botId: string
  botName: string
  title: string
  status: BotItemStatus
  chatId: string
  waitingOn: string | null
  updatedAt: number
  questions: ChiefOfStaffQuestionSummary[]
}

export type RawWorkerSnapshot = {
  dispatchId: string
  botId: string | null
  botName: string | null
  title: string
  status: 'active' | 'failed'
  updatedAt: number
  worktreeId: string | null
}

export type RawSessionSnapshot = {
  sessionId: string
  title: string
  sourceKind: 'bot' | 'workspace' | 'person' | 'group' | 'external'
  sourceName: string
  botId?: string
  agent: string | null
  lastAsked: string | null
  lastReply: string | null
  updatedAt: number
}

export type RawActivityEventSnapshot = {
  id: string
  kind: 'notification' | 'approval' | 'automation_failure' | 'bot_activity'
  title: string
  summary: string
  source: string
  createdAt: number
}

export type RawAutomationFailureSnapshot = {
  runId: string
  automationId: string
  automationName: string
  botName: string | null
  error: string
  failedAt: number
}

export type ChiefOfStaffConnectorProvider = {
  listConnections: () => Promise<readonly ContextConnectionSummary[]>
  searchItems: (params: {
    since?: number | null
    provider?: string
    limit: number
  }) => Promise<readonly ContextItem[]> | readonly ContextItem[]
  syncReadOnly?: (connectorId: ContextConnectorId, accountId: string) => Promise<void>
  listPendingApprovals: () => readonly WriteApprovalRequest[]
}

export type ChiefOfStaffMailDispatchResult = {
  messageId: string | null
  targetChatId?: string | null
  targetItemNumber?: number | null
}

export type ChiefOfStaffServiceDeps = {
  store: ChiefOfStaffStore
  listBots: () => readonly Bot[]
  getBotRuntimeStatus: (bot: Bot) => Promise<{
    status: ChiefOfStaffBotRuntimeStatus
    activeChatCount: number
  }>
  listBotItems: (params: {
    botIds: readonly string[]
    statuses?: readonly BotItemStatus[]
    since?: number | null
    limit: number
  }) => Promise<readonly RawBotItemSnapshot[]>
  listWorkers: (params: {
    since?: number | null
    limit: number
  }) => Promise<readonly RawWorkerSnapshot[]>
  listSessions: (params: {
    since?: number | null
    query?: string
    agent?: string
    limit: number
  }) => Promise<readonly RawSessionSnapshot[]>
  listActivityEvents: (params: {
    since?: number | null
    limit: number
  }) => Promise<readonly RawActivityEventSnapshot[]>
  listFailedAutomations: (params: {
    since?: number | null
    limit: number
  }) => Promise<readonly RawAutomationFailureSnapshot[]>
  connectors: ChiefOfStaffConnectorProvider
  dispatchDelegationMail: (input: {
    cosBot: Bot
    targetBot: Bot
    subject: string
    body: string
    type: 'handoff' | 'question'
    chat?: string
    item?: string
  }) => Promise<ChiefOfStaffMailDispatchResult>
  getMessageStatus?: (messageId: string) => 'pending' | 'delivered' | 'replied' | 'failed' | null
  now?: () => number
}
