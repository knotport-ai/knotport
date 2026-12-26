// An item's Activity in time order: its own events, plus each linked worker's start and finish read
// from the worker's own record (never stored on the item). A worker's link event is its start.
// A Needs you question and its status move come in one write: the comment carries both.
// The owner's reply quotes the question line it answers (bot-item-question-answers.ts); the move the
// answer caused (`cause: 'answer'`) is not shown while the question is loaded. Answers recorded by
// older hosts are replies like any other.
import { visibleBotText } from './bot-visible-text'
import { itemWaitEnded } from '../automations/item-wait-events'
import { botItemWordsBesideAnswers } from './bot-item-answer-lines'
import { botItemQuestionLine } from './bot-item-ask'
import {
  botItemLinksOnePerChain,
  type BotItem,
  type BotItemEvent,
  type BotItemLinkView
} from './bot-items'
import {
  botItemQuestionPairing,
  type BotItemAskEnd,
  type BotItemQuestionPairing
} from './bot-item-question-answers'

type DispatchLink = Extract<BotItemLinkView, { kind: 'dispatch' }>

export type BotItemActivityEntry =
  | { kind: 'event'; key: string; at: number; event: BotItemEvent }
  | {
      kind: 'comment'
      key: string
      at: number
      event: BotItemEvent
      /** The agent waits on this question (an ask: on its open lines): its mark and quick replies show. */
      waiting: boolean
      /** On an ask: per question line, the owner comment that answered it. */
      answers?: (BotItemEvent | null)[]
      /** On an ask: per line, answered only by order (a comment naming no line). */
      byOrder?: boolean[]
      /** On an ask a later one replaced, or answered with the rest skipped: its open lines take no answer. */
      ended?: BotItemAskEnd
      /** On the owner's reply to a question: the question it answers, by its first line. */
      replyTo?: { eventId: string; text: string }
      /** The owner's words sent with answers to several questions: the answers read on the ask's lines,
       *  so the card shows only these, quoting no question. */
      beside?: string
    }
  | { kind: 'worker'; key: string; at: number; phase: 'started' | 'finished'; link: DispatchLink }

/** Why a worker stopped without a report, worded as the chat's worker strip words it. */
export function botItemWorkerStopReason(link: DispatchLink): string | null {
  const stopped = link.state === 'failed' || link.state === 'stopped'
  return stopped && !link.report && link.reason?.trim() ? link.reason.trim() : null
}

/** The question an owner's comment answers (`answers`), or null for any other event. */
function answeredQuestion(event: BotItemEvent): string | null {
  return event.kind === 'commented' &&
    event.actor.kind === 'owner' &&
    typeof event.data.answers === 'string'
    ? event.data.answers
    : null
}

/** The owner's words beside the answers a comment gave an ask of several questions by name. */
function besideAnswers(event: BotItemEvent, pairing: BotItemQuestionPairing): string | null {
  const paired = pairing.replies.get(event.id)
  const ask = paired ? pairing.questions.get(paired.questionId) : undefined
  // A recorded answer's free-text lines show only on its card (botItemAnswerWords reads them as null).
  if (
    !ask ||
    ask.shape.decisions.length < 2 ||
    typeof event.data.text !== 'string' ||
    Array.isArray(event.data.decisions)
  ) {
    return null
  }
  return botItemWordsBesideAnswers(
    ask.shape,
    event.data.text,
    ask.answers.map((answer, index) => answer?.id === event.id && !ask.byOrder[index])
  )
}

function linksOnlyWorkers(event: BotItemEvent): boolean {
  const links = Array.isArray(event.data.links) ? event.data.links : []
  return links.length > 0 && links.every((link) => String(link).startsWith('dispatch:'))
}

function asksWith(comment?: BotItemEvent, status?: BotItemEvent): boolean {
  return (
    comment?.kind === 'commented' &&
    status?.kind === 'status' &&
    status.data.to === 'needs_you' &&
    !status.data.note &&
    comment.actionId !== undefined &&
    comment.actionId === status.actionId
  )
}

/** A snooze ending (or starting) is written between a comment and the move it came with, so pairing
 *  reads past it. */
function isSnoozeMark(event: BotItemEvent): boolean {
  return event.kind === 'snoozed' || event.kind === 'unsnoozed'
}

/** What a reply quotes: the ask's line it answered, else its loaded question's first line, else the
 *  question an older host kept with a recorded answer (`asked`). */
function replyQuote(
  event: BotItemEvent,
  comments: ReadonlyMap<string, BotItemEvent>,
  pairing: BotItemQuestionPairing
): { eventId: string; text: string } | undefined {
  const paired = pairing.replies.get(event.id)
  if (paired) {
    return { eventId: paired.questionId, text: botItemQuestionLine(paired.decision.question) }
  }
  const eventId = answeredQuestion(event)
  if (eventId === null) {
    return undefined
  }
  const asked = comments.get(eventId)?.data.text ?? event.data.asked
  const text = typeof asked === 'string' ? botItemQuestionLine(asked) : ''
  return text ? { eventId, text } : undefined
}

function eventEntries(
  item: Pick<BotItem, 'question' | 'status' | 'waitingAsk'>,
  events: readonly BotItemEvent[]
): BotItemActivityEntry[] {
  const entries: BotItemActivityEntry[] = []
  const comments = new Map<string, BotItemEvent>()
  for (const event of events) {
    if (event.kind === 'commented') {
      comments.set(event.id, event)
    }
  }
  const pairing = botItemQuestionPairing(item, events)
  // An ask waits, read or still on an earlier page.
  const askWaiting =
    [...pairing.questions.values()].some(({ waiting }) => waiting) ||
    (item.waitingAsk !== undefined && !pairing.questions.has(item.waitingAsk))
  const kept = events.filter((event) => !isSnoozeMark(event))
  const place = new Map(kept.map((event, index) => [event, index]))
  const prev = (event: BotItemEvent): BotItemEvent | undefined => {
    const index = place.get(event)
    return index === undefined ? undefined : kept[index - 1]
  }
  for (const event of events) {
    if (event.kind === 'linked' && linksOnlyWorkers(event)) {
      continue
    }
    // A newer host's shape this build can't read is left out, never drawn blank.
    if (event.kind === 'wait_ended' && !itemWaitEnded(event.data)) {
      continue
    }
    if (!isSnoozeMark(event) && asksWith(prev(event), event)) {
      continue
    }
    if (event.kind === 'status' && event.data.cause === 'answer') {
      // Its reply is the owner's comment of the same write (an early unsnooze can come between),
      // which quotes the question; with the question on an earlier page the move stays.
      const reply = prev(event)
      if (
        reply &&
        comments.has(answeredQuestion(reply) ?? '') &&
        (!event.actionId || event.actionId === reply.actionId)
      ) {
        continue
      }
    }
    if (event.kind !== 'commented') {
      entries.push({ kind: 'event', key: event.id, at: event.at, event })
      continue
    }
    const beside = besideAnswers(event, pairing)
    const replyTo = beside === null ? replyQuote(event, comments, pairing) : undefined
    const asked = pairing.questions.get(event.id)
    entries.push({
      kind: 'comment',
      key: event.id,
      at: event.at,
      event,
      // A question asked in prose waits while it is the item's question and no ask waits before it.
      waiting: asked
        ? asked.waiting
        : event.id === item.question?.eventId &&
          !event.data.botMailId &&
          event.actor.kind !== 'owner' &&
          !askWaiting,
      ...(asked ? { answers: asked.answers, byOrder: asked.byOrder } : {}),
      ...(asked?.ended ? { ended: asked.ended } : {}),
      ...(replyTo ? { replyTo } : {}),
      ...(beside !== null ? { beside } : {})
    })
  }
  return entries
}

export function botItemActivity(
  item: Pick<BotItem, 'links' | 'question' | 'status' | 'waitingAsk'>,
  events: readonly BotItemEvent[]
): BotItemActivityEntry[] {
  const entries = eventEntries(item, events.filter(visibleItemEvent))
  for (const link of botItemLinksOnePerChain(item.links)) {
    if (link.kind !== 'dispatch') {
      continue
    }
    if (link.startedAt !== null) {
      entries.push({
        kind: 'worker',
        key: `${link.ref}:started`,
        at: link.startedAt,
        phase: 'started',
        link
      })
    }
    if (link.settledAt !== null) {
      entries.push({
        kind: 'worker',
        key: `${link.ref}:finished`,
        at: link.settledAt,
        phase: 'finished',
        link
      })
    }
  }
  return entries.sort((a, b) => a.at - b.at)
}

/** The move a Waiting item's card stands in for, in that move's place in Activity: its latest status
 *  event, while that set Waiting. */
export function botItemWaitEntryKey(
  item: Pick<BotItem, 'status' | 'wait'>,
  entries: readonly BotItemActivityEntry[]
): string | null {
  if (item.status !== 'waiting' || !item.wait) {
    return null
  }
  const last = entries.findLast((entry) => entry.kind === 'event' && entry.event.kind === 'status')
  return last?.kind === 'event' && last.event.data.to === 'waiting' ? last.key : null
}

/** The ask the item waits on now, as its comment entry: where a replaced ask leads. */
export function botItemLiveAskKey(entries: readonly BotItemActivityEntry[]): string | null {
  return entries.find((entry) => entry.kind === 'comment' && entry.waiting)?.key ?? null
}

export function visibleItemEvent(event: BotItemEvent): boolean {
  const { data, actor } = event
  if (event.kind === 'commented') {
    if (
      actor.kind === 'owner' &&
      (event.sender || data.botMailId || data.from || data.orchestration)
    ) {
      return false
    }
    if (!['bot', 'owner', 'knotport'].includes(actor.kind)) {
      return false
    }
  }
  return [data.text, data.note, data.asked].every(
    (value) => typeof value !== 'string' || !value || visibleBotText(value) === value
  )
}

type ActivityKind =
  | 'human_comment'
  | 'bot_reply'
  | 'needs_you_question'
  | 'needs_you_answer'
  | 'delivery_acceptance'
  | 'item_status'
  | 'item_event'
type VisibleRow =
  | { kind: ActivityKind; event: BotItemEvent; replyTo?: string }
  | { kind: 'worker_started' | 'worker_finished'; ref: string; at: number }

/** The same ordered cards as BotItemActivityList. Worker references point into this item's links. */
export function visibleItemActivity(item: BotItem, events: readonly BotItemEvent[]) {
  const rows = botItemActivity(item, events).map((entry): VisibleRow => {
    if (entry.kind === 'worker') {
      return {
        kind: entry.phase === 'started' ? 'worker_started' : 'worker_finished',
        ref: entry.link.ref,
        at: entry.at
      }
    }
    const { event } = entry
    if (entry.kind === 'event') {
      return {
        kind:
          event.kind !== 'status'
            ? 'item_event'
            : event.data.cause === 'accept'
              ? 'delivery_acceptance'
              : 'item_status',
        event
      }
    }
    if (event.actor.kind === 'owner') {
      return entry.replyTo
        ? { kind: 'needs_you_answer', event, replyTo: entry.replyTo.text }
        : { kind: 'human_comment', event }
    }
    return {
      kind:
        entry.waiting || entry.answers || event.data.revision ? 'needs_you_question' : 'bot_reply',
      event
    }
  })
  return { version: 1 as const, itemUid: item.uid, botId: item.owner.botId, rows }
}
