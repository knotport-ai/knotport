import type { BotItemStatus } from './bot-items'
import type { BotItemOwnerActionKind } from './bot-item-owner-action'

// Navigation and presentation only. The host never accepts an endpoint or authority from a client.
export type TaskEndpoint = {
  uid: string
  botId: string
  chatId: string
  sessionId?: string
  number: number
  name: string
  avatar?: string | null
  title?: string
}

export type TaskQuestionOption = {
  label: string
  detail?: string
  recommended?: boolean
}

export type TaskQuestionLine = {
  question: string
  options: TaskQuestionOption[]
  answered: boolean
  answerText?: string
  multi?: boolean
}

export type TaskQuestionSnapshot = {
  /** Canonical event row id on the originating task. */
  event: number
  /** Wire event id (`e<n>`). */
  eventId: string
  /** Epoch milliseconds when the question was asked. */
  askedAt: number
  context: string
  intent?: BotItemOwnerActionKind
  /** The ask hands a result over for the owner's acceptance (`bot item deliver`). */
  delivery?: true
  waiting: boolean
  ended?: 'replaced' | 'skipped' | 'closed' | null
  /** True when the question comes from a plain Needs you comment without structured options. */
  plainQuestion?: boolean
  lines: TaskQuestionLine[]
}

export type SharedTaskMirrorKind = 'handoff' | 'reference'

export type SharedTaskView = {
  /** Stable canonical pair/mirror key derived on the host. */
  id: string
  kind: SharedTaskMirrorKind
  origin: TaskEndpoint
  /** The coordinating bot's task (or chat-only endpoint when `uid` is empty). */
  mirror: TaskEndpoint
  question?: TaskQuestionSnapshot
}

export type SharedTaskLinkTarget = {
  uid: string
  number: number
  title: string
  status: BotItemStatus
  ownerBotId: string
  ownerBotName: string
}

export type SharedTaskAnswerResult = {
  status: 'answered' | 'already_answered'
  eventId?: string | null
}

export const TASK_NOTICE_OPEN = 'notifications:openTask'

export type TaskNotice = { botId: string; uid: string } & (
  | { requestId: string; version: number }
  | { questionId: string }
)
