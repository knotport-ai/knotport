import { visibleBotText } from '../../../shared/bots/bot-visible-text'
import type { AgentSessionConversationView } from '../../../shared/agent-session/lifecycle/leases/agent-session-conversation-view'
import { isKnotportSessionId } from '../../../shared/agent-session/identity/knotport-session-address'
import { botOfHomeWorkspace } from '../../../shared/bots/bot-homes'
import { formatPlainTextPreview } from '../../../shared/text/markdown-preview'
import { botHomeRootOf } from '../../bots/bot-home-chat-name'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import {
  clearedInto,
  readAgentSessionRecordStore
} from '../orchestration/addressing/session-lineage/structured-session-lineage'
import { gatewayMayMessageBotChat, type BotChatRuntime } from './gateway-bot-chat-access'
import { compactGatewayText } from './gateway-compact-text'
import type { GatewayFact } from './gateway-shadow-store'

/** A chat the owner has not touched for this long is history, not something waiting on them. */
export const GATEWAY_BOT_CHAT_WINDOW_MS = 48 * 60 * 60 * 1000
const MAX_CHATS = 64

export type GatewayBotChatRuntime = BotChatRuntime

/** A reply that ends by asking is the agent handing the turn back for an answer. The saved reply
 *  is a preview, so a long reply whose question falls past its cut reads as a plain reply. */
export function gatewayReplyAsks(reply: string): boolean {
  return /[?\uFF1F]$/.test(reply.trimEnd())
}

export function gatewayBotChatTaskId(root: string): string {
  return `bot-chat:${root}`
}

function chatFacts(
  record: AgentSessionConversationView,
  root: string,
  botId: string,
  botName: string,
  /** The task a phone started this chat as; its replies are told under that task, not a second one. */
  startedTaskId: string | undefined
): GatewayFact[] {
  const turn = record.lastTurn
  if (!turn) {
    return []
  }
  const taskId = startedTaskId ?? gatewayBotChatTaskId(root)
  const reply = turn.reply
    ? compactGatewayText(formatPlainTextPreview(visibleBotText(turn.reply)), 240)
    : ''
  const failed = turn.outcome === 'failure'
  const asks = turn.state === 'settled' && !failed && reply !== '' && gatewayReplyAsks(turn.reply!)
  const facts: GatewayFact[] = []
  if (startedTaskId === undefined) {
    facts.push({
      kind: 'task',
      task: {
        id: taskId,
        title:
          compactGatewayText(
            formatPlainTextPreview(
              visibleBotText(record.conversationName ?? '') || visibleBotText(turn.prompt ?? '')
            ),
            160
          ) || compactGatewayText(botName, 160),
        status:
          turn.state === 'open' ? 'running' : failed ? 'failed' : asks ? 'blocked' : 'completed',
        createdAt: record.createdAt,
        botId,
        conversationId: record.sessionId,
        ...(turn.state === 'settled' ? { completedAt: turn.at } : {})
      }
    })
  }
  if (turn.state !== 'settled' || reply === '') {
    return facts
  }
  facts.push(
    asks
      ? {
          kind: 'attention',
          attention: {
            kind: 'decision',
            // The stable root identifies the question. Its target names the live delivery journal.
            id: `bot-chat-question:${root}:${turn.at}`,
            taskId,
            decisionType: 'question',
            status: 'open',
            summary: reply,
            occurredAt: turn.at,
            sourceRevision: String(turn.at),
            target: { kind: 'chat', botId, sessionId: record.sessionId }
          }
        }
      : {
          kind: 'attention',
          attention: {
            kind: 'information',
            id: `bot-chat-reply:${root}:${turn.at}`,
            taskId,
            outcome: failed ? 'failed' : 'completed',
            summary: reply,
            occurredAt: turn.at
          }
        }
  )
  return facts
}

/** The owner's recent chats with their bots: what was asked, what the bot said last, and, when it
 *  said it as a question, a decision the owner can answer from the phone. Null when the chat
 *  store is not open yet, so an unread source never clears what was already published. */
export async function readGatewayBotChats(
  runtime: GatewayBotChatRuntime,
  now: number,
  startedByPhone: (root: string) => Promise<boolean> | boolean = () => false
): Promise<GatewayFact[] | null> {
  const host = getStructuredAgentSessionHost()
  const store = readAgentSessionRecordStore()
  if (!host || !store) {
    return null
  }
  if (!runtime.bots.enabled()) {
    return []
  }
  const bots = runtime.bots.list()
  const rootOf = botHomeRootOf(host)
  const facts: GatewayFact[] = []
  const recent = store
    .listRecords()
    .filter(
      (record) =>
        isKnotportSessionId(record.sessionId) &&
        clearedInto(record) === null &&
        record.lastTurn !== undefined &&
        now - record.lastTurn.at <= GATEWAY_BOT_CHAT_WINDOW_MS
    )
    .sort((a, b) => b.lastTurn!.at - a.lastTurn!.at)
    .slice(0, MAX_CHATS)
  for (const record of recent) {
    const bot = botOfHomeWorkspace(bots, record.location.workspaceId)
    // Only a chat the phone may also write to is shown, so every question listed can be answered.
    if (!bot || !gatewayMayMessageBotChat(runtime, bot, record.sessionId)) {
      continue
    }
    const root = rootOf(record.sessionId)
    facts.push(
      ...chatFacts(
        record,
        root,
        bot.id,
        bot.name,
        (await startedByPhone(root)) ? `gateway-task:${root}` : undefined
      )
    )
  }
  return facts
}

/** Whether this session's turns are already told through `readGatewayBotChats`. */
export function gatewayBotChatCovers(runtime: GatewayBotChatRuntime, sessionId: string): boolean {
  const record = readAgentSessionRecordStore()?.getRecord(sessionId)
  const bot = record && botOfHomeWorkspace(runtime.bots.list(), record.location.workspaceId)
  return !!bot && gatewayMayMessageBotChat(runtime, bot, sessionId)
}
