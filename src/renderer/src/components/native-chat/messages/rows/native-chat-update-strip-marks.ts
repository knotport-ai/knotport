// The marks a strip of background updates draws before its count: what its newest updates came from,
// each once. Agents of one kind share a mark, as they share an icon.
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import type { AgentMessageSender } from '../../../../../../shared/agent-session/journal/agent-session-message-source'
import type { OrchestrationSessionWorker } from '../../../../../../shared/orchestration-session-workers'
import { isBotItemMailSource } from '../../../../../../shared/bots/bot-item-owner'
import { agentMessageSessionWorker } from '../../../../../../shared/agent-session/view/messages/agent-message-dispatch'
import {
  agentMessagePrimarySender,
  agentMessageSavedKind,
  agentMessageSenderIsSelfNamed
} from '../../../../../../shared/agent-session/view/messages/agent-message-presentation'

const NATIVE_CHAT_STRIP_MARKS = 3

/** Enough senders of an unrecorded kind to find three marks among; each is looked up live. */
const CANDIDATES = 6

export type NativeChatStripMarkCandidate = {
  /** The same for updates whose marks look alike. */
  key: string
  kind: 'sender' | 'item' | 'automation' | 'knotport'
  message: NativeChatMessage
  /** A sender whose kind neither its mail nor the chat's workers say. */
  unknownSender?: AgentMessageSender
}

function candidateOf(
  message: NativeChatMessage,
  workers: readonly OrchestrationSessionWorker[]
): NativeChatStripMarkCandidate {
  // An answered ask is its item's news too: a tick, half under the next mark, would read as an arrow.
  if (message.botItemNote || isBotItemMailSource(message.from)) {
    return { key: 'item', kind: 'item', message }
  }
  if (message.from) {
    const sender = agentMessagePrimarySender(message.from)
    const address = `sender:${sender?.party.address ?? ''}`
    // A bot and a person each have a face of their own.
    if (sender?.bot || sender?.person) {
      return { key: address, kind: 'sender', message }
    }
    const kind = agentMessageSessionWorker(message, workers)?.agent ?? agentMessageSavedKind(sender)
    return kind
      ? { key: `agent:${kind}`, kind: 'sender', message }
      : { key: address, kind: 'sender', message, unknownSender: sender }
  }
  const kind =
    message.automationRun ||
    message.automationSaved ||
    message.waitEnded ||
    message.blocks.some((block) => block.type === 'text' && block.automationResult)
      ? 'automation'
      : 'knotport'
  return { key: kind, kind, message }
}

/** One update per mark, newest first. */
export function nativeChatStripMarkCandidates(
  updates: readonly NativeChatMessage[],
  workers: readonly OrchestrationSessionWorker[]
): readonly NativeChatStripMarkCandidate[] {
  const found = new Map<string, NativeChatStripMarkCandidate>()
  for (let index = updates.length - 1; index >= 0 && found.size < CANDIDATES; index -= 1) {
    const candidate = candidateOf(updates[index]!, workers)
    if (!found.has(candidate.key)) {
      found.set(candidate.key, candidate)
    }
  }
  return [...found.values()]
}

/** The marks to draw, oldest first, so the newest sits on top, beside the words it brought.
 *  `agentTypeOf`: what the sender of the candidate at `index` runs, as its chat says now. */
export function nativeChatStripMarks(
  candidates: readonly NativeChatStripMarkCandidate[],
  agentTypeOf: (index: number) => string | undefined
): readonly NativeChatStripMarkCandidate[] {
  const marks = new Map<string, NativeChatStripMarkCandidate>()
  candidates.forEach((candidate, index) => {
    const { unknownSender } = candidate
    const key = unknownSender
      ? `agent:${agentTypeOf(index) ?? (agentMessageSenderIsSelfNamed(unknownSender) ? 'command' : '')}`
      : candidate.key
    if (!marks.has(key) && marks.size < NATIVE_CHAT_STRIP_MARKS) {
      marks.set(key, { ...candidate, key })
    }
  })
  return [...marks.values()].toReversed()
}
