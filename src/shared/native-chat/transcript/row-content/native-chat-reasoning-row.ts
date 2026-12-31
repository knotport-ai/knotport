// Derive reasoning disclosure/headlines from host start/end facts so desktop/mobile show the same lifecycle.

import { isRootAgentJournalItem } from '../../../agent-session/journal/agent-session-journal-producer'
import { deriveNativeChatRowContent, nativeChatRowRendersContent } from './native-chat-row-content'
import { formatNativeChatDuration } from '../turns/native-chat-turn-status'
import { clipAtWord } from '../../../text/surrogate-safe-text-slice'
import type { NativeChatMessage } from '../../native-chat-types'

/** An open reasoning block and the text it has so far. */
export type NativeChatLiveReasoning = { message: NativeChatMessage; markdown: string }

/** Newest content of the live working turn must be an open reasoning block. Only nativeChatLiveLine consumes it,
 * so the block row hides exactly while the disclosing line draws. */
export function selectNativeChatLiveReasoning(
  messages: readonly NativeChatMessage[],
  inLiveWorkingTurn: (index: number) => boolean
): NativeChatLiveReasoning | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (!message || !inLiveWorkingTurn(index)) {
      continue
    }
    if (message.role === 'user') {
      return null
    }
    // A notice is not newer content, and a subagent's reasoning draws in its own section.
    if (message.role === 'system' || !isRootAgentJournalItem(message)) {
      continue
    }
    if (message.role !== 'reasoning') {
      if (!nativeChatRowRendersContent(message.blocks)) {
        continue
      }
      return null
    }
    // Not `=== 'running'`: a host that keeps no lifecycle gets the same single live slot.
    if (message.state === 'completed') {
      return null
    }
    const { markdown } = deriveNativeChatRowContent(message.blocks)
    return markdown.trim().length > 0 ? { message, markdown } : null
  }
  return null
}

/** One key per reasoning block, read by the live line and the finished row alike. */
export function nativeChatReasoningDisclosureKey(messageId: string): string {
  return `reasoning:${messageId}`
}

const MAX_REASONING_SUMMARY_LENGTH = 120

/** A thought in one plain line: its headline, else its first sentence. Null when it holds no word or
 *  number, so a thought the provider kept to itself takes no row. */
export function nativeChatReasoningSummary(markdown: string): string | null {
  for (let start = 0; start <= markdown.length;) {
    const lineEnd = markdown.indexOf('\n', start)
    const end = lineEnd === -1 ? markdown.length : lineEnd
    const line = markdown.slice(start, end)
    start = end + 1
    const text = line
      .replace(/^\s*(?:#{1,6}|[-*+>]|\d+[.)])(?:\s+|$)/, '')
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/`/g, '')
      // Emphasis goes, also one still arriving; a lone `*` between numbers multiplies them.
      .replace(/(\*{1,3})([^\s*](?:[^*]*[^\s*])?)\1/g, '$2')
      .replace(/(^|[^\w*)\]])\*+(?=[^\s*])/g, '$1')
      .trim()
    if (/[\p{L}\p{N}]/u.test(text)) {
      const sentence = /^.+?(?:[.!?](?=\s|$)|[\u3002\uff01\uff1f])/u.exec(text)?.[0] ?? text
      return clipAtWord(sentence.replace(/[.\u3002]$/u, ''), MAX_REASONING_SUMMARY_LENGTH)
    }
  }
  return null
}

/** Whether a row has anything to show for itself: a thought without a word or number does not. */
export function nativeChatThoughtDraws(
  message: Pick<NativeChatMessage, 'role' | 'blocks'>
): boolean {
  return (
    message.role !== 'reasoning' ||
    nativeChatReasoningSummary(deriveNativeChatRowContent(message.blocks).markdown) !== null
  )
}

export type NativeChatReasoningHeadline =
  /** From a host that kept no lifecycle, or not yet ended: nothing is claimed. */
  | { kind: 'reasoning' }
  /** Ended, with no span the host saw. */
  | { kind: 'thought' }
  | { kind: 'thoughtFor'; duration: string }

/** What a thought's row reads of its lifecycle. */
export type NativeChatThoughtTimes = Pick<NativeChatMessage, 'state' | 'completedAt' | 'timestamp'>

/** `live`: the row is drawn inside its working turn or working subagent. */
export function nativeChatReasoningHeadline(
  message: NativeChatThoughtTimes,
  options: { live: boolean }
): NativeChatReasoningHeadline {
  return nativeChatPauseHeadline([message], options)
}

/** The headline of thoughts that follow each other, oldest first, drawn as one: the newest says whether
 *  they ended, and the time is each thought's own added up, so no wait between them counts. */
export function nativeChatPauseHeadline(
  thoughts: readonly NativeChatThoughtTimes[],
  { live }: { live: boolean }
): NativeChatReasoningHeadline {
  const newest = thoughts.at(-1)
  // Not ended yet, so it claims no past tense.
  if (newest?.state === undefined || (live && newest.state !== 'completed')) {
    return { kind: 'reasoning' }
  }
  let thoughtMs: number | null = null
  for (const { state, completedAt, timestamp } of thoughts) {
    // An open row in a turn that is no longer live ended unseen, so it claims no duration.
    if (state === 'completed' && completedAt !== undefined && timestamp !== null) {
      thoughtMs = (thoughtMs ?? 0) + Math.max(0, completedAt - timestamp)
    }
  }
  return thoughtMs === null
    ? { kind: 'thought' }
    : { kind: 'thoughtFor', duration: formatNativeChatDuration(Math.max(1, thoughtMs / 1000)) }
}

/** English copy for clients without a translation catalog; desktop translates the same three. */
const NATIVE_CHAT_REASONING_COPY = {
  reasoning: 'Reasoning',
  thought: 'Thought',
  thoughtFor: (duration: string) => `Thought for ${duration}`
} as const

export function nativeChatReasoningHeadlineText(headline: NativeChatReasoningHeadline): string {
  return headline.kind === 'thoughtFor'
    ? NATIVE_CHAT_REASONING_COPY.thoughtFor(headline.duration)
    : NATIVE_CHAT_REASONING_COPY[headline.kind]
}
