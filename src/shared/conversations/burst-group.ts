// Groups consecutive short messages from one person. A pure projection: messages are never changed.
import { hasMessageAttachments } from './chat-attachments'
import { extractDiscussionThreadId, extractMessageThreadId } from './message-thread'

export type BurstRules = {
  maxGapMs: number
  maxCharsPerMessage: number
  maxMessages: number
  maxTotalChars: number
}

export const DEFAULT_BURST_RULES: Readonly<BurstRules> = Object.freeze({
  maxGapMs: 25_000,
  maxCharsPerMessage: 80,
  maxMessages: 10,
  maxTotalChars: 280
})

/** Two messages stay ordinary bubbles in a transcript; three or more fold into one. */
export const BURST_UI_FOLD_MIN_MESSAGES = 3

/** What the grouping reads from a message. `MessageView` satisfies it as it is. */
export type BurstMessage = {
  clientId: string
  serverId?: string | null
  conversationId: string
  serverSeq?: number | null
  senderId: string
  senderKind?: string
  kind?: string
  body: string
  mentions?: readonly { kind: string; botId?: string }[]
  metadata?: Record<string, unknown>
  localDocumentNames?: readonly string[]
  createdAt: string
  state?: string
  replyToMessageId?: string | null
  deletedAt?: string
}

export type BurstGroup<T extends BurstMessage = BurstMessage> = {
  /** Keyed by the first message, so a group that grows keeps its identity. */
  id: string
  conversationId: string
  senderId: string
  /** The original message objects, oldest first. */
  parts: readonly T[]
  firstSeq: number | null
  lastSeq: number | null
  startedAt: string
  endedAt: string
  /** The one Bot this group speaks to, if any. */
  botTarget: string | null
  /** Every part's text on one line. */
  text: string
}

export type BurstItem<T extends BurstMessage = BurstMessage> =
  | { kind: 'message'; message: T }
  | { kind: 'burst'; burst: BurstGroup<T> }

export type BurstIneligibleReason =
  | 'deleted'
  | 'not-a-person'
  | 'not-text'
  | 'failed-send'
  | 'empty'
  | 'multi-line'
  | 'too-long'
  | 'code'
  | 'link'
  | 'quote'
  | 'forwarded'
  | 'attachment'
  | 'discussion'
  | 'several-bots'

export type BurstBreakReason =
  | 'other-sender'
  | 'other-thread'
  | 'gap'
  | 'day'
  | 'cap-messages'
  | 'cap-chars'
  | 'other-bot'

const LINK_RE = /\b(?:[a-z][a-z\d+.-]*:\/\/|www\.|mailto:)\S+/i

type Run<T> = { parts: T[]; chars: number; botTarget: string | null }

/** Counts code points, so an emoji or a CJK character is one. */
export function burstTextLength(text: string): number {
  return Array.from(text).length
}

export function burstBotTargets(message: Pick<BurstMessage, 'mentions'>): string[] {
  const targets = new Set<string>()
  for (const mention of message.mentions ?? []) {
    if (mention.kind === 'bot' && mention.botId) {
      targets.add(mention.botId)
    }
  }
  return [...targets]
}

/** Why a message can never share a group, or null when it can. */
export function burstIneligibleReason(
  message: BurstMessage,
  rules: Readonly<BurstRules> = DEFAULT_BURST_RULES
): BurstIneligibleReason | null {
  if (message.deletedAt) {
    return 'deleted'
  }
  if ((message.senderKind ?? 'person') !== 'person') {
    return 'not-a-person'
  }
  if ((message.kind ?? 'text') !== 'text') {
    return 'not-text'
  }
  if (message.state === 'failed') {
    return 'failed-send'
  }
  if (hasMessageAttachments(message.metadata) || message.localDocumentNames?.length) {
    return 'attachment'
  }
  const body = message.body.trim()
  if (!body) {
    return 'empty'
  }
  if (/[\r\n\u2028\u2029]/.test(body)) {
    return 'multi-line'
  }
  if (burstTextLength(body) > rules.maxCharsPerMessage) {
    return 'too-long'
  }
  if (body.includes('`')) {
    return 'code'
  }
  if (LINK_RE.test(body)) {
    return 'link'
  }
  if (message.replyToMessageId || message.metadata?.quote) {
    return 'quote'
  }
  if (message.metadata?.forwarded) {
    return 'forwarded'
  }
  if (extractDiscussionThreadId(message.metadata) || message.metadata?.discussion_id) {
    return 'discussion'
  }
  return burstBotTargets(message).length > 1 ? 'several-bots' : null
}

function sameLocalDay(left: string, right: string): boolean {
  return new Date(left).toDateString() === new Date(right).toDateString()
}

function gapMs(last: BurstMessage, next: BurstMessage): number {
  const gap = Date.parse(next.createdAt) - Date.parse(last.createdAt)
  // An unsent message is stamped by this computer, whose clock can trail the service's.
  return gap < 0 && (next.serverSeq ?? null) === null ? 0 : gap
}

function runBreakReason<T extends BurstMessage>(
  run: Run<T>,
  next: T,
  rules: Readonly<BurstRules>
): BurstBreakReason | null {
  const last = run.parts.at(-1)!
  if (last.senderId !== next.senderId || last.conversationId !== next.conversationId) {
    return 'other-sender'
  }
  if (extractMessageThreadId(last.metadata) !== extractMessageThreadId(next.metadata)) {
    return 'other-thread'
  }
  const gap = gapMs(last, next)
  if (!(gap >= 0 && gap <= rules.maxGapMs)) {
    return 'gap'
  }
  if (!sameLocalDay(last.createdAt, next.createdAt)) {
    return 'day'
  }
  if (run.parts.length >= rules.maxMessages) {
    return 'cap-messages'
  }
  if (run.chars + burstTextLength(next.body.trim()) > rules.maxTotalChars) {
    return 'cap-chars'
  }
  const target = burstBotTargets(next)[0]
  return target && run.botTarget && run.botTarget !== target ? 'other-bot' : null
}

function toRun<T extends BurstMessage>(messages: readonly T[]): Run<T> {
  return {
    parts: [...messages],
    chars: messages.reduce((sum, message) => sum + burstTextLength(message.body.trim()), 0),
    botTarget: messages.flatMap(burstBotTargets)[0] ?? null
  }
}

/** Why `next` cannot join the group made of `parts`, or null when it can. */
export function burstBreakReason<T extends BurstMessage>(
  parts: readonly T[],
  next: T,
  rules: Readonly<BurstRules> = DEFAULT_BURST_RULES
): BurstBreakReason | null {
  return parts.length === 0 ? null : runBreakReason(toRun(parts), next, rules)
}

function toBurst<T extends BurstMessage>({ parts, botTarget }: Run<T>): BurstGroup<T> {
  const first = parts[0]!
  const last = parts.at(-1)!
  return {
    id: `burst:${first.clientId}`,
    conversationId: first.conversationId,
    senderId: first.senderId,
    parts,
    firstSeq: first.serverSeq ?? null,
    lastSeq: last.serverSeq ?? null,
    startedAt: first.createdAt,
    endedAt: last.createdAt,
    botTarget,
    text: parts.map((part) => part.body.trim()).join(' ')
  }
}

/** Splits a transcript, oldest first, into plain messages and groups of two or more. */
export function projectBurstGroups<T extends BurstMessage>(
  messages: readonly T[],
  rules: Readonly<BurstRules> = DEFAULT_BURST_RULES
): BurstItem<T>[] {
  const items: BurstItem<T>[] = []
  let run: Run<T> | null = null
  const flush = (): void => {
    if (run) {
      items.push(
        run.parts.length === 1
          ? { kind: 'message', message: run.parts[0]! }
          : { kind: 'burst', burst: toBurst(run) }
      )
    }
    run = null
  }
  for (const message of messages) {
    const reason = burstIneligibleReason(message, rules)
    if (reason === 'deleted') {
      continue
    }
    if (reason) {
      flush()
      items.push({ kind: 'message', message })
      continue
    }
    if (run && runBreakReason(run, message, rules)) {
      flush()
    }
    run ??= { parts: [], chars: 0, botTarget: null }
    run.parts.push(message)
    run.chars += burstTextLength(message.body.trim())
    run.botTarget ??= burstBotTargets(message)[0] ?? null
  }
  flush()
  return items
}

/** A group is full once no further message could join it. */
export function isBurstFull(
  burst: Pick<BurstGroup, 'parts' | 'text'>,
  rules: Readonly<BurstRules> = DEFAULT_BURST_RULES
): boolean {
  const chars = burst.parts.reduce((sum, part) => sum + burstTextLength(part.body.trim()), 0)
  return burst.parts.length >= rules.maxMessages || chars >= rules.maxTotalChars
}

export type BurstHistoryMetadata = { n: number; from_seq: number | null; span: string }

const clockOf = (iso: string): string => new Date(iso).toISOString().slice(11, 19)

export function burstSpan(burst: Pick<BurstGroup, 'startedAt' | 'endedAt'>): string {
  return `${clockOf(burst.startedAt)}–${clockOf(burst.endedAt)}`
}

/** What a quoted history says about a group that fills one of its slots. */
export function burstHistoryMetadata(burst: BurstGroup): BurstHistoryMetadata {
  return { n: burst.parts.length, from_seq: burst.firstSeq, span: burstSpan(burst) }
}
