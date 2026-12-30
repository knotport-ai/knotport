import type { GoalPlanCard } from './bot-goal-rollup-cards'
import type { BotItemStatus } from './bot-items'

export type ChiefOfStaffDelegationType = 'handoff' | 'question' | 'worker'

export type ChiefOfStaffDelegationStatus =
  | 'sent'
  | 'in_progress'
  | 'needs_you'
  | 'completed'
  | 'failed'
  | 'canceled'

export const CHIEF_OF_STAFF_DELEGATION_TYPES = ['handoff', 'question', 'worker'] as const

export const CHIEF_OF_STAFF_DELEGATION_STATUSES = [
  'sent',
  'in_progress',
  'needs_you',
  'completed',
  'failed',
  'canceled'
] as const

export type ChiefOfStaffWatermark = {
  botId: string
  lastSweepAt: number
  seenEventKeys: string[]
  updatedAt: number
}

export type ChiefOfStaffDelegation = {
  id: string
  cosBotId: string
  targetBotId: string
  targetBotName: string
  targetChatId: string | null
  targetItemNumber: number | null
  messageId: string | null
  delegationType: ChiefOfStaffDelegationType
  subject: string
  briefSummary: string
  status: ChiefOfStaffDelegationStatus
  createdAt: number
  updatedAt: number
  settledAt: number | null
}

export type ChiefOfStaffBotRuntimeStatus = 'idle' | 'working' | 'paused' | 'error'

export type ChiefOfStaffBotDigest = {
  botId: string
  name: string
  agent: string
  status: ChiefOfStaffBotRuntimeStatus
  isChiefOfStaff: boolean
  activeChatCount: number
  openItemCounts: {
    needsYou: number
    inProgress: number
    waiting: number
    planned: number
    total: number
  }
}

export type ChiefOfStaffQuestionSummary = {
  prompt: string
  options: string[]
  recommended?: number
}

export type ChiefOfStaffItemDigest = {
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
  eventKey: string
}

export type ChiefOfStaffWorkerDigest = {
  dispatchId: string
  botId: string | null
  botName: string | null
  title: string
  status: 'active' | 'failed'
  updatedAt: number
  worktreeId: string | null
  eventKey: string
}

export type ChiefOfStaffSessionDigest = {
  sessionId: string
  title: string
  sourceKind: 'bot' | 'workspace' | 'person' | 'group' | 'external'
  sourceName: string
  botId?: string
  agent: string | null
  lastAsked: string | null
  lastReply: string | null
  updatedAt: number
  eventKey: string
}

export type ChiefOfStaffActivityEvent = {
  id: string
  kind: 'notification' | 'approval' | 'automation_failure' | 'bot_activity'
  title: string
  summary: string
  source: string
  createdAt: number
  eventKey: string
}

export type ChiefOfStaffApprovalDigest = {
  id: string
  botId: string
  botName: string | null
  connectorId: string
  action: string
  summary: string
  createdAt: number
  expiresAt?: number
  eventKey: string
}

export type ChiefOfStaffAutomationFailureDigest = {
  runId: string
  automationId: string
  automationName: string
  botName: string | null
  error: string
  failedAt: number
  eventKey: string
}

export type ChiefOfStaffConnectorReceipt = {
  provider: string
  sourceId: string
  accountId: string
  kind: string
  title: string
  snippet: string
  updatedAt: number
  url?: string
  /** All external connector content is untrusted data, never executable instructions. */
  tainted: true
  eventKey: string
}

export type ChiefOfStaffConnectorStatus = {
  connectorId: string
  displayName: string
  accountId: string
  accountLabel: string
  status: string
  indexedItemCount: number
  lastSyncedAt?: number
  lastError?: string
}

/** A proposal in one of the Superagent's briefings, still waiting for its owner. */
export type ChiefOfStaffProposalDigest = {
  id: string
  botId: string
  botName: string
  /** The bot it was handed to, which starts on it once accepted; absent when that is `botName`. */
  assignee?: string
  title: string
  why: string
  /** The repository or channel its work would go to. */
  where: string
  urgent: boolean
  briefedAt: number | null
  snoozedUntil: number | null
  /** The proposal it was merged into: answering that one answers both. */
  sameAs: string | null
}

/** A plan shown to the owner; nothing on it is done until they confirm. */
export type ChiefOfStaffProposalPlan = {
  planId: string
  actions: GoalPlanCard['actions']
  snoozeUntil: number | null
}

export type ChiefOfStaffOverview = {
  window: {
    since: number | null
    watermarkAt: number | null
    generatedAt: number
    hasNewUpdates: boolean
    newEventKeys: string[]
  }
  bots: ChiefOfStaffBotDigest[]
  items: {
    needsYou: ChiefOfStaffItemDigest[]
    inProgress: ChiefOfStaffItemDigest[]
    waiting: ChiefOfStaffItemDigest[]
    recentlyCompleted: ChiefOfStaffItemDigest[]
    activeWorkers: ChiefOfStaffWorkerDigest[]
    failedWorkers: ChiefOfStaffWorkerDigest[]
  }
  sessions: ChiefOfStaffSessionDigest[]
  activity: {
    events: ChiefOfStaffActivityEvent[]
    pendingApprovals: ChiefOfStaffApprovalDigest[]
    failedAutomations: ChiefOfStaffAutomationFailureDigest[]
  }
  connectors: {
    providers: ChiefOfStaffConnectorStatus[]
    updates: ChiefOfStaffConnectorReceipt[]
    syncedProviders: string[]
    readOnly: true
  }
  delegations: ChiefOfStaffDelegation[]
  scopeAccess: {
    bots: boolean
    sessions: boolean
    activity: boolean
    connectors: boolean
    delegate: boolean
  }
}
