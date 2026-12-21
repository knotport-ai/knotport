import { visibleBotText } from '../../../shared/bots/bot-visible-text'
import { isKnotportSessionId } from '../../../shared/agent-session/identity/knotport-session-address'
import { botOfHomeWorkspace } from '../../../shared/bots/bot-homes'
import type { GatewaySnapshot, GatewayTask } from '../../../shared/gateway/gateway-v1'
import { formatPlainTextPreview } from '../../../shared/text/markdown-preview'
import { botHomeRootOf } from '../../bots/bot-home-chat-name'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import {
  clearedInto,
  readAgentSessionRecordStore
} from '../orchestration/addressing/session-lineage/structured-session-lineage'
import { gatewayMayMessageBotChat, type BotChatRuntime } from './gateway-bot-chat-access'
import { gatewayBotChatTaskId, gatewayReplyAsks } from './gateway-bot-chat-source'
import { compactGatewayText } from './gateway-compact-text'

export type GatewayThreadSummary = {
  id: string
  title: string
  status: GatewayTask['status']
  botId?: string
  conversationId?: string
  /** When something last happened in it; the list is ordered by this, newest first. */
  activityAt: number
  preview?: string
}

export type GatewayThreadCursor = { at: number; id: string }

export type GatewayThreadQuery = {
  botId?: string
  since?: number
  before?: GatewayThreadCursor
  limit: number
}

export type GatewayThreadPage = { items: GatewayThreadSummary[]; next?: GatewayThreadCursor }

type Candidate = { at: number; id: string; make: () => GatewayThreadSummary | undefined }

/** One page of the owner's tasks and bot chats, newest first. The phone asks for a page at a time
 *  with a time floor and an optional bot, so it never holds the whole history. Tasks the gateway
 *  already publishes come from the snapshot; older bot chats come from the chat store, and only
 *  the ones on the returned page are checked and summarized. */
export function listGatewayThreads(
  runtime: BotChatRuntime,
  snapshot: GatewaySnapshot,
  query: GatewayThreadQuery
): GatewayThreadPage {
  const candidates: Candidate[] = []
  const latest = new Map<string, { at: number; summary: string }>()
  for (const record of snapshot.records) {
    if (record.kind !== 'attention' || !record.attention.taskId) {
      continue
    }
    const { taskId, occurredAt, summary } = record.attention
    const prior = latest.get(taskId)
    if (!prior || occurredAt > prior.at) {
      latest.set(taskId, { at: occurredAt, summary })
    }
  }
  const published = new Set<string>()
  for (const record of snapshot.records) {
    if (record.kind !== 'task') {
      continue
    }
    const { task } = record
    if (task.conversationId) {
      published.add(task.conversationId)
    }
    // A task a phone started is its chat, including ones recorded before tasks named their chat.
    if (task.id.startsWith('gateway-task:')) {
      published.add(task.id.slice('gateway-task:'.length))
    }
    if (query.botId && task.botId !== query.botId) {
      continue
    }
    const news = latest.get(task.id)
    const at = Math.max(task.createdAt, task.completedAt ?? 0, news?.at ?? 0)
    candidates.push({
      at,
      id: task.id,
      make: () => ({
        id: task.id,
        title: visibleBotText(task.title) || 'Agent update',
        status: task.status,
        ...(task.botId ? { botId: task.botId } : {}),
        ...(task.conversationId ? { conversationId: task.conversationId } : {}),
        activityAt: at,
        ...(news ? { preview: visibleBotText(news.summary) } : {})
      })
    })
  }
  const host = getStructuredAgentSessionHost()
  const store = readAgentSessionRecordStore()
  if (host && store && runtime.bots.enabled()) {
    const bots = runtime.bots.list()
    const rootOf = botHomeRootOf(host)
    for (const record of store.listRecords()) {
      const turn = record.lastTurn
      if (
        !turn ||
        published.has(record.sessionId) ||
        !isKnotportSessionId(record.sessionId) ||
        clearedInto(record) !== null
      ) {
        continue
      }
      candidates.push({
        at: turn.at,
        id: gatewayBotChatTaskId(record.sessionId),
        make: () => {
          const bot = botOfHomeWorkspace(bots, record.location.workspaceId)
          if (
            !bot ||
            (query.botId && bot.id !== query.botId) ||
            !gatewayMayMessageBotChat(runtime, bot, record.sessionId)
          ) {
            return undefined
          }
          const reply = turn.reply
            ? compactGatewayText(formatPlainTextPreview(visibleBotText(turn.reply)), 240)
            : ''
          const failed = turn.outcome === 'failure'
          return {
            id: gatewayBotChatTaskId(rootOf(record.sessionId)),
            title:
              compactGatewayText(
                formatPlainTextPreview(
                  visibleBotText(record.conversationName ?? '') || visibleBotText(turn.prompt ?? '')
                ),
                160
              ) || compactGatewayText(bot.name, 160),
            status:
              turn.state === 'open'
                ? 'running'
                : failed
                  ? 'failed'
                  : reply !== '' && gatewayReplyAsks(turn.reply!)
                    ? 'blocked'
                    : 'completed',
            botId: bot.id,
            conversationId: record.sessionId,
            activityAt: turn.at,
            ...(reply ? { preview: reply } : {})
          }
        }
      })
    }
  }
  const { since, before } = query
  const ordered = candidates
    .filter(
      (candidate) =>
        (since === undefined || candidate.at >= since) &&
        (!before ||
          candidate.at < before.at ||
          (candidate.at === before.at && candidate.id < before.id))
    )
    .sort((a, b) => b.at - a.at || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
  const items: GatewayThreadSummary[] = []
  let last: Candidate | undefined
  let more = false
  for (const candidate of ordered) {
    if (items.length === query.limit) {
      more = true
      break
    }
    const item = candidate.make()
    last = candidate
    if (item) {
      items.push(item)
    }
  }
  return { items, ...(more && last ? { next: { at: last.at, id: last.id } } : {}) }
}
