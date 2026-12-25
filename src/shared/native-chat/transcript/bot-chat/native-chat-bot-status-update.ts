// What one update in a bot's chat says beside its group's header: what happened, who did it, one line of
// words and how long it took. The header names the item, so an update never repeats its title.
import { agentMessageDisplayText } from '../../../agent-session/view/messages/agent-message-display-text'
import {
  agentMessagePrimarySender,
  agentMessageSavedKind,
  agentMessageShownName
} from '../../../agent-session/view/messages/agent-message-presentation'
import { agentMessagePreviewLine } from '../../../agent-session/view/messages/agent-message-preview-line'
import type { AgentTurnOutcome } from '../../../agent-status/lifecycle/agent-turn-outcome'
import { formatAgentTypeLabel } from '../../../agent-status/presentation/agent-type-label'
import type { BotItemNoteItem, BotItemNoteView } from '../../../bots/bot-item-note'
import type { BotItemStatus } from '../../../bots/bot-items'
import type { OrchestrationSessionWorker } from '../../../orchestration-session-workers'
import type { NativeChatMessage } from '../../native-chat-types'
import { nativeChatProseToMarkdown } from '../row-content/native-chat-prose'
import type { BotStatusFacts } from './native-chat-bot-status-groups'

const MAX_TITLE_LINES = 4

/** The line without the item's title at either end; empty when the title is all it says. */
function withoutTitle(line: string, title: string): string {
  const words = line.replace(/^(?:re:\s*)+/i, '').trim()
  const lower = words.toLowerCase()
  const named = title.trim().toLowerCase()
  if (!named || !lower.includes(named)) {
    return line
  }
  if (lower.startsWith(named)) {
    const rest = words.slice(named.length)
    if (!rest.trim()) {
      return ''
    }
    const joint = /^\s*[:\uFF1A\u00B7|\u2013\u2014-]+\s*/.exec(rest)
    return joint ? rest.slice(joint[0].length).trim() : line
  }
  if (lower.endsWith(named)) {
    const rest = words.slice(0, -named.length)
    const joint = /\s*[:\uFF1A\u00B7|\u2013\u2014-]+\s*$/.exec(rest)
    return joint ? rest.slice(0, joint.index).trim() : line
  }
  return line
}

/** The first line with words that says more than the title of the item it is about. */
export function botStatusLine(text: string, title?: string | null): string {
  if (!title) {
    return agentMessagePreviewLine(text).line
  }
  let rest = text.trim()
  for (let read = 0; read < MAX_TITLE_LINES && rest; read += 1) {
    const { line } = agentMessagePreviewLine(rest)
    const said = withoutTitle(line, title)
    if (said || !line) {
      return said
    }
    const next = rest.indexOf('\n')
    rest = next === -1 ? '' : rest.slice(next + 1).trim()
  }
  return ''
}

/** The words another agent sent, without their mail envelope; empty when the envelope can't be read. */
function agentWords(message: NativeChatMessage): string {
  const { blocks, from, shortened } = message
  return (
    agentMessageDisplayText(blocks, from, shortened) ??
    (from?.orchestration ? '' : nativeChatProseToMarkdown(blocks))
  )
}

export type BotItemNoteSummary = {
  /** The change made the item. */
  created: boolean
  status: BotItemStatus
  /** The note, comment or question that came with the change; empty when none did. */
  text: string
}

/** A note about one item as its row under that item says it. */
export function botItemNoteSummary(note: BotItemNoteView): BotItemNoteSummary {
  const { entries } = note
  const said = entries.findLast(
    (entry) =>
      (entry.event === 'status' && entry.note) || (entry.event === 'commented' && entry.text)
  )
  const words =
    said?.event === 'status' ? said.note : said?.event === 'commented' ? said.text : undefined
  const last = entries.at(-1)!
  return {
    created: entries.some((entry) => entry.event === 'made'),
    status: last.status,
    text: botStatusLine(words ?? '', last.title)
  }
}

/** Every item a note changed once, as of its last change. */
export function botItemNoteItems(note: BotItemNoteView): BotItemNoteItem[] {
  const items = new Map(
    note.entries.map(({ uid, number, title, status }) => [uid, { uid, number, title, status }])
  )
  return [...items.values()]
}

/** How a worker ended and how long it ran; null while it runs or when its host can't say. */
export function botWorkerEnd(
  worker: Pick<OrchestrationSessionWorker, 'state' | 'startedAt' | 'settledAt'> | undefined
): { outcome: AgentTurnOutcome; durationMs: number } | null {
  if (!worker || worker.settledAt === null) {
    return null
  }
  const durationMs = Math.max(0, worker.settledAt - worker.startedAt)
  switch (worker.state) {
    case 'completed':
      return { outcome: 'success', durationMs }
    case 'failed':
      return { outcome: 'failure', durationMs }
    case 'stopped':
      return { outcome: 'cancellation', durationMs }
    case 'working':
    case 'unverifiable':
      return null
  }
}

export type BotAgentUpdate = {
  action: 'started' | 'reported'
  text: string
  /** Who it is from; its agent's name when all it was called is the item's title. */
  name: string | null
  agent?: string
  end: ReturnType<typeof botWorkerEnd>
}

/** A worker's start or report, or another agent's message, as its row under `title` says it. */
export function botAgentUpdate(
  message: NativeChatMessage,
  facts: BotStatusFacts,
  title?: string | null
): BotAgentUpdate {
  const sender = message.from && agentMessagePrimarySender(message.from)
  const worker = facts.workerOf(message)
  const agent = worker?.agent ?? agentMessageSavedKind(sender)
  const name = agentMessageShownName(sender)
  return {
    action: message.agentStart ? 'started' : 'reported',
    text: botStatusLine(agentWords(message), title),
    name: agent && title && name && !withoutTitle(name, title) ? formatAgentTypeLabel(agent) : name,
    ...(agent ? { agent } : {}),
    end: facts.endsWorker(message) ? botWorkerEnd(worker) : null
  }
}
