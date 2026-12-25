import { visibleBotReplyText, visibleBotText } from '../../../shared/bots/bot-visible-text'
import type { AgentSessionConversationView } from '../../../shared/agent-session/lifecycle/leases/agent-session-conversation-view'
import type { AgentSessionLastTurn } from '../../../shared/agent-session/lifecycle/records/agent-session-last-turn'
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
import type { GatewayFact } from './gateway-shadow-facts'

/** A chat the owner has not touched for this long is history, not something waiting on them. */
export const GATEWAY_BOT_CHAT_WINDOW_MS = 48 * 60 * 60 * 1000
const MAX_CHATS = 64

export type GatewayBotChatRuntime = BotChatRuntime

/** The lifecycle of a chat turn. Numbered items and active prompts publish their own decisions. */
export function gatewayBotChatTurnStatus(
  turn: AgentSessionLastTurn
): 'running' | 'failed' | 'completed' {
  return turn.state === 'open' ? 'running' : turn.outcome === 'failure' ? 'failed' : 'completed'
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
    ? compactGatewayText(formatPlainTextPreview(visibleBotReplyText(turn.reply)), 240)
    : ''
  const status = gatewayBotChatTurnStatus(turn)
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
        status,
        createdAt: record.createdAt,
        botId,
        conversationId: record.sessionId,
        ...(turn.state === 'settled' ? { completedAt: turn.at } : {})
      }
    })
  }
  if (status === 'running' || reply === '') {
    return facts
  }
  facts.push({
    kind: 'attention',
    attention: {
      kind: 'information',
      id: `bot-chat-reply:${root}:${turn.at}`,
      taskId,
      outcome: status,
      summary: reply,
      occurredAt: turn.at
    }
  })
  return facts
}

/** The owner's recent chats with their bots and their latest replies. Null while the chat store
 *  is closed, so an unread source never clears what was already published. */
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
    // List only the owner's chats that the phone can open and reply to.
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
