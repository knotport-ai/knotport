import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import type { Bot } from '../../../shared/bot-types'
import { localOwnerOrigin } from '../../../shared/bots/bot-acts-for'
import { botOfHomeWorkspace } from '../../../shared/bots/bot-homes'
import { createChatKnotportSessionIdResolver } from '../../runtime/orchestration/addressing/session-lineage/canonical-knotport-session-id'
import { readAgentSessionRecordStore } from '../../runtime/orchestration/addressing/session-lineage/structured-session-lineage'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { isBotBackgroundRun } from '../bot-background-run-records'
import { requireStructuredHost } from '../bot-chat-session'
import type { BotItemClose } from '../bot-items-reads'
import type { BotItemRecord } from '../bot-items-records'
import type { DreamSignal } from './dream-lessons'

type Window = { since: number; through: number }
const inWindow = (at: number, window: Window) => at > window.since && at <= window.through

export function dreamChatSignals(
  sessionId: string,
  items: readonly AgentJournalRenderItem[],
  window: Window
): DreamSignal[] {
  return items.flatMap(({ itemId, observedAt, body, recovered }) => {
    if (
      body.kind !== 'message' ||
      body.role !== 'user' ||
      !inWindow(observedAt, window) ||
      recovered ||
      body.from ||
      body.origin ||
      body.asker ||
      body.itemOwner ||
      body.memorySource ||
      body.triggeredBy ||
      body.automationTaint ||
      body.connectorDelivery ||
      body.connectorClaim ||
      body.command ||
      body.inheritedContext ||
      body.sentAs ||
      (body.typedBy?.by !== 'host' && !(body.typedBy?.by === 'device' && body.typedBy.own === true))
    ) {
      return []
    }
    if (!body.blocks.every((block) => block.type === 'text')) {
      return []
    }
    const text = body.blocks.map((block) => (block.type === 'text' ? block.text : '')).join('\n')
    return text ? [{ id: `${sessionId} ${itemId}`, at: observedAt, evidence: 'chat', text }] : []
  })
}

export function dreamItemSignal(
  work: Pick<BotItemRecord, 'uid' | 'closedAt' | 'closeNote'>,
  close: BotItemClose | undefined,
  window: Window
): DreamSignal | null {
  // An agent's own outcome can contain quoted tool output. Only the human owner's close note is evidence.
  return work.closedAt !== null &&
    inWindow(work.closedAt, window) &&
    work.closeNote &&
    close?.actor.kind === 'owner' &&
    !close.actor.person &&
    localOwnerOrigin(close.actsFor) !== 'restricted'
    ? { id: work.uid, at: work.closedAt, evidence: 'item', text: work.closeNote }
    : null
}

export function dreamBotSessions(bot: Bot) {
  return (readAgentSessionRecordStore()?.listRecords() ?? []).filter(
    (record) => botOfHomeWorkspace([bot], record.location.workspaceId) !== null
  )
}

async function dreamItemSignals(runtime: KnotportRuntimeService, bot: Bot, window: Window) {
  const store = runtime.botItems.store()
  const signals: DreamSignal[] = []
  const limit = 100
  let cursor: { at: number; number: number } | undefined
  for (;;) {
    const { items } = await store.list({
      botId: bot.id,
      statuses: ['done', 'canceled'],
      actsForAccounts: null,
      limit,
      cursor
    })
    const closed = items.flatMap((item) =>
      item.closedAt !== null && inWindow(item.closedAt, window)
        ? [{ uid: item.uid, closedAt: item.closedAt }]
        : []
    )
    if (closed.length) {
      const closes = await store.closes(closed)
      for (const item of items) {
        const signal = dreamItemSignal(item, closes[item.uid], window)
        if (signal) {
          signals.push(signal)
        }
      }
    }
    const last = items.at(-1)
    if (!last || items.length < limit || last.lastActivityAt <= window.since) {
      return signals
    }
    cursor = { at: last.lastActivityAt, number: last.number }
  }
}

export async function gatherDreamSignals(
  runtime: KnotportRuntimeService,
  bot: Bot,
  window: Window
) {
  const host = await requireStructuredHost(runtime)
  const rootOf = createChatKnotportSessionIdResolver()
  const records = dreamBotSessions(bot).filter(
    (r) =>
      !isBotBackgroundRun(runtime.lookAround, r) &&
      Math.max(r.lastTurn?.at ?? 0, r.updatedAt) > window.since
  )
  const actsFor = runtime
    .getOrchestrationDb()
    .listBotConversationActsFor(records.map((r) => rootOf(r.sessionId)))
  const chatSignals: DreamSignal[] = []
  let chats = 0
  for (const record of records) {
    const scope = actsFor.get(rootOf(record.sessionId))
    if (
      scope?.triggeredBy ||
      scope?.listHolder ||
      localOwnerOrigin(scope?.actsFor) === 'restricted'
    ) {
      continue
    }
    const reads = await host.journalReads(record.sessionId)
    const { snapshot } = await reads.operationWindow({
      observedSince: window.since,
      turnShape: true,
      withoutToolOutput: true,
      anchorsOnly: true
    })
    const signals = dreamChatSignals(record.sessionId, snapshot.items, window)
    if (signals.length) {
      chats++
      chatSignals.push(...signals)
    }
  }
  const outcomes = await dreamItemSignals(runtime, bot, window)
  return {
    chats,
    items: outcomes.length,
    signals: [...chatSignals, ...outcomes].sort((a, b) => a.at - b.at)
  }
}
