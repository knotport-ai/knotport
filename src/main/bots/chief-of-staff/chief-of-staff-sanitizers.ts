import type { Bot } from '../../../shared/bot-types'
import type { BotItemStatus } from '../../../shared/bots/bot-items'
import {
  boundedRedactedPreview,
  redactChiefOfStaffText
} from '../../../shared/bots/chief-of-staff-policy'
import type {
  ChiefOfStaffActivityEvent,
  ChiefOfStaffApprovalDigest,
  ChiefOfStaffAutomationFailureDigest,
  ChiefOfStaffConnectorReceipt,
  ChiefOfStaffConnectorStatus,
  ChiefOfStaffDelegationStatus,
  ChiefOfStaffItemDigest,
  ChiefOfStaffSessionDigest,
  ChiefOfStaffWorkerDigest
} from '../../../shared/bots/chief-of-staff-types'
import type {
  ContextConnectionSummary,
  ContextItem,
  WriteApprovalRequest
} from '../../../shared/context-adapters/types'
import {
  ChiefOfStaffValidationError,
  type RawActivityEventSnapshot,
  type RawAutomationFailureSnapshot,
  type RawBotItemSnapshot,
  type RawSessionSnapshot,
  type RawWorkerSnapshot
} from './chief-of-staff-service-types'

export const COS_DEFAULT_LIMIT = 30
export const COS_MAX_LIMIT = 100

export function clampCosLimit(limit: number | undefined, fallback = COS_DEFAULT_LIMIT): number {
  if (limit === undefined || !Number.isFinite(limit)) {
    return fallback
  }
  return Math.min(Math.max(Math.trunc(limit), 1), COS_MAX_LIMIT)
}

export function parseCosSince(since: number | string | null | undefined): number | null {
  if (since === undefined || since === null) {
    return null
  }
  if (typeof since === 'number') {
    return Number.isFinite(since) ? since : null
  }
  const trimmed = since.trim()
  if (!trimmed) {
    return null
  }
  const numeric = Number(trimmed)
  if (Number.isFinite(numeric) && /^\d+$/.test(trimmed)) {
    return numeric
  }
  const parsed = Date.parse(trimmed)
  if (Number.isNaN(parsed)) {
    throw new ChiefOfStaffValidationError(`Invalid --since timestamp: ${since}`)
  }
  return parsed
}

export function resolveBotBySelector(bots: readonly Bot[], selector: string): Bot | null {
  const trimmed = selector.trim()
  const needle = trimmed.toLowerCase().startsWith('bot:') ? trimmed.slice(4).trim() : trimmed
  if (!needle) {
    return null
  }
  const lowered = needle.toLowerCase()
  return (
    bots.find((bot) => bot.id === needle) ??
    bots.find((bot) => bot.name.toLowerCase() === lowered) ??
    null
  )
}

export function sanitizeItem(item: RawBotItemSnapshot): ChiefOfStaffItemDigest {
  return {
    uid: item.uid,
    number: item.number,
    botId: item.botId,
    botName: item.botName,
    title: boundedRedactedPreview(item.title, 180) ?? '(untitled)',
    status: item.status,
    chatId: item.chatId,
    waitingOn: boundedRedactedPreview(item.waitingOn, 180),
    updatedAt: item.updatedAt,
    questions: item.questions.map((question) => ({
      prompt: boundedRedactedPreview(question.prompt, 200) ?? '',
      options: question.options.map((option) => boundedRedactedPreview(option, 100) ?? ''),
      ...(question.recommended !== undefined ? { recommended: question.recommended } : {})
    })),
    eventKey: `item:${item.uid}:${item.status}:${item.updatedAt}`
  }
}

export function sanitizeWorker(worker: RawWorkerSnapshot): ChiefOfStaffWorkerDigest {
  return {
    dispatchId: worker.dispatchId,
    botId: worker.botId,
    botName: worker.botName,
    title: boundedRedactedPreview(worker.title, 180) ?? '(worker)',
    status: worker.status,
    updatedAt: worker.updatedAt,
    worktreeId: worker.worktreeId,
    eventKey: `worker:${worker.dispatchId}:${worker.status}:${worker.updatedAt}`
  }
}

export function sanitizeSession(session: RawSessionSnapshot): ChiefOfStaffSessionDigest {
  return {
    sessionId: session.sessionId,
    title: boundedRedactedPreview(session.title, 160) ?? '(untitled session)',
    sourceKind: session.sourceKind,
    sourceName: session.sourceName,
    ...(session.botId ? { botId: session.botId } : {}),
    agent: session.agent,
    lastAsked: boundedRedactedPreview(session.lastAsked, 220),
    lastReply: boundedRedactedPreview(session.lastReply, 220),
    updatedAt: session.updatedAt,
    eventKey: `session:${session.sessionId}:${session.updatedAt}`
  }
}

export function sanitizeActivityEvent(event: RawActivityEventSnapshot): ChiefOfStaffActivityEvent {
  return {
    id: event.id,
    kind: event.kind,
    title: boundedRedactedPreview(event.title, 160) ?? '(activity)',
    summary: boundedRedactedPreview(event.summary, 240) ?? '',
    source: event.source,
    createdAt: event.createdAt,
    eventKey: `activity:${event.id}:${event.createdAt}`
  }
}

export function sanitizeApproval(
  approval: WriteApprovalRequest,
  botsById: ReadonlyMap<string, Bot>
): ChiefOfStaffApprovalDigest {
  return {
    id: approval.id,
    botId: approval.botId,
    botName: botsById.get(approval.botId)?.name ?? null,
    connectorId: String(approval.connectorId),
    action: approval.action,
    summary: boundedRedactedPreview(approval.summary, 240) ?? '(pending write approval)',
    createdAt: approval.createdAt,
    ...(approval.expiresAt !== undefined ? { expiresAt: approval.expiresAt } : {}),
    eventKey: `approval:${approval.id}:${approval.status}`
  }
}

export function sanitizeAutomationFailure(
  failure: RawAutomationFailureSnapshot
): ChiefOfStaffAutomationFailureDigest {
  return {
    runId: failure.runId,
    automationId: failure.automationId,
    automationName: boundedRedactedPreview(failure.automationName, 140) ?? '(automation)',
    botName: failure.botName,
    error: boundedRedactedPreview(failure.error, 240) ?? 'Automation failed',
    failedAt: failure.failedAt,
    eventKey: `automation_failure:${failure.runId}:${failure.failedAt}`
  }
}

export function sanitizeConnectorItem(item: ContextItem): ChiefOfStaffConnectorReceipt {
  return {
    provider: String(item.connectorId),
    sourceId: item.id,
    accountId: item.accountId,
    kind: item.kind,
    title: boundedRedactedPreview(item.title, 180) ?? '(untitled)',
    snippet: boundedRedactedPreview(item.snippet || item.body, 260) ?? '',
    updatedAt: item.updatedAt,
    ...(item.sourceUrl ? { url: item.sourceUrl } : {}),
    tainted: true,
    eventKey: `connector:${String(item.connectorId)}:${item.id}:${item.updatedAt}`
  }
}

export function sanitizeConnectorStatus(
  conn: ContextConnectionSummary
): ChiefOfStaffConnectorStatus {
  return {
    connectorId: String(conn.connectorId),
    displayName: conn.displayName,
    accountId: conn.accountId,
    accountLabel: conn.accountLabel,
    status: conn.status,
    indexedItemCount: conn.indexedItemCount ?? 0,
    ...(conn.lastSyncedAt !== undefined ? { lastSyncedAt: conn.lastSyncedAt } : {}),
    ...(conn.lastError ? { lastError: redactChiefOfStaffText(conn.lastError) } : {})
  }
}

export function mapBotItemStatusToDelegationStatus(
  status: BotItemStatus
): ChiefOfStaffDelegationStatus {
  switch (status) {
    case 'needs_you':
      return 'needs_you'
    case 'done':
      return 'completed'
    case 'canceled':
      return 'canceled'
    case 'working':
    case 'waiting':
    case 'planned':
      return 'in_progress'
  }
}
