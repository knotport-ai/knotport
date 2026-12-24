import {
  isAgentTurnOutcome,
  type AgentTurnOutcome
} from '../../../agent-status/lifecycle/agent-turn-outcome'
import type { AgentTurnInitiator } from '../../requests/agent-turn-initiator'

/** `quiet` marks a reply an older build counted though no person asked for it. It keeps its position, so
 *  every saved read still points at the same reply, and adds nothing to the unread number. */
export type ReplyTurn = { id: string; at: number; quiet?: true }
export const REPLY_HISTORY_LIMIT = 1024
export const QUIET_REPLY_LIMIT = 64

export type AgentSessionLastTurn = {
  replyId?: string
  /** Durable reply identities for this session. No message bodies travel with the counts. */
  replies?: ReplyTurn[]
  /** Monotonic position of the last reply, including IDs evicted from the tail. */
  replySequence?: number
  /** Latest reply acknowledged by the owner on any of their devices. */
  replySeenThrough?: number
  /** Replies already present when this record first gained shared read tracking. */
  replyBaseline?: number
  /** Every reply in `replies` was sorted by who asked for it. Absent on a history an older build wrote
   *  or added to; the next launch sorts it (`trySortLegacyBotReplies`). */
  repliesSorted?: true
  /** Replies no person asked for (a worker's wake, an automation's run). They never add to
   *  `replySequence`; the chat only shows that something moved. */
  quietReplies?: ReplyTurn[]
  /** The time of the newest quiet reply the owner has seen on any device. */
  quietSeenAt?: number
  /** A person's turn ended while work it started was still running, so that work's report is owed. */
  reportOwed?: true
  state: 'open' | 'settled'
  outcome?: AgentTurnOutcome
  /** With a `failure` outcome: what failed, as an `AgentSessionFailureKind`; read it through
   *  `isAgentSessionFailureKind`, since a newer host may write a kind this one doesn't know. */
  failureKind?: string
  at: number
  prompt?: string
  reply?: string
}

export const AGENT_SESSION_TURN_PREVIEW_CHARS = 280

/** Optional metadata must never make the conversation itself unreadable. */
export function isAgentSessionLastTurn(value: unknown): value is AgentSessionLastTurn {
  if (typeof value !== 'object' || value === null) {
    return false
  }
  return (
    'state' in value &&
    (value.state === 'open' || value.state === 'settled') &&
    'at' in value &&
    typeof value.at === 'number' &&
    Number.isSafeInteger(value.at) &&
    value.at >= 0 &&
    (!('outcome' in value) || value.outcome === undefined || isAgentTurnOutcome(value.outcome)) &&
    (!('failureKind' in value) ||
      value.failureKind === undefined ||
      (typeof value.failureKind === 'string' && value.failureKind.length <= 64)) &&
    (!('replySequence' in value) ||
      (typeof value.replySequence === 'number' &&
        Number.isSafeInteger(value.replySequence) &&
        value.replySequence >= 0)) &&
    (!('replyBaseline' in value) ||
      (typeof value.replyBaseline === 'number' &&
        Number.isSafeInteger(value.replyBaseline) &&
        value.replyBaseline >= 0)) &&
    (!('replySeenThrough' in value) ||
      (typeof value.replySeenThrough === 'number' &&
        Number.isSafeInteger(value.replySeenThrough) &&
        value.replySeenThrough >= 0)) &&
    (!('quietReplies' in value) || isReplyTurns(value.quietReplies, QUIET_REPLY_LIMIT)) &&
    (!('quietSeenAt' in value) || Number.isSafeInteger(value.quietSeenAt)) &&
    (!('reportOwed' in value) || value.reportOwed === undefined || value.reportOwed === true) &&
    (!('repliesSorted' in value) || value.repliesSorted === true) &&
    (!('replyId' in value) || typeof value.replyId === 'string') &&
    (!('replies' in value) || isReplyTurns(value.replies, REPLY_HISTORY_LIMIT)) &&
    (!('prompt' in value) || isPreview(value.prompt)) &&
    (!('reply' in value) || isPreview(value.reply))
  )
}

function isReplyTurns(value: unknown, limit: number): boolean {
  return (
    Array.isArray(value) &&
    value.length <= limit &&
    value.every((item) => typeof item?.id === 'string' && Number.isSafeInteger(item.at))
  )
}

function isPreview(value: unknown): boolean {
  return (
    value === undefined ||
    (typeof value === 'string' && value.length <= AGENT_SESSION_TURN_PREVIEW_CHARS)
  )
}

/** What the host knew of a turn when it settled; it decides whether the reply is counted. */
export type SettledTurnContext = {
  initiator: AgentTurnInitiator
  /** Work this session started is still running. */
  openWork: boolean
}

/** A person's own turn is answered to them, and so is the last report of the work it started. */
function settledReply(
  owed: boolean,
  replied: boolean,
  context: SettledTurnContext | undefined
): { counted: boolean; owed: boolean } {
  if (!context || context.initiator === 'person') {
    return { counted: true, owed: context ? context.openWork : owed }
  }
  const report = context.initiator === 'agent' && owed && !context.openWork
  return { counted: report, owed: owed && !(report && replied) }
}

// Merge inside the serialized record update. Two completions can precede the next renderer read.
export function withReplyHistory(
  previous: AgentSessionLastTurn | undefined,
  turn: AgentSessionLastTurn,
  /** Absent when the host could not tell: the reply counts as a person's. */
  context?: SettledTurnContext
): AgentSessionLastTurn {
  const { replyId, at } = turn
  const replies = previous?.replies ?? []
  const quiet = previous?.quietReplies ?? []
  const sequence = previous?.replySequence ?? replies.length
  const known =
    replyId !== undefined &&
    (replies.some((entry) => entry.id === replyId) || quiet.some((entry) => entry.id === replyId))
  const settled =
    turn.state === 'settled' && !known
      ? settledReply(previous?.reportOwed === true, replyId !== undefined, context)
      : { counted: false, owed: previous?.reportOwed === true }
  const latest: AgentSessionLastTurn = {
    ...turn,
    ...(previous?.replySeenThrough ? { replySeenThrough: previous.replySeenThrough } : {}),
    ...(previous?.replyBaseline === undefined ? {} : { replyBaseline: previous.replyBaseline }),
    ...(quiet.length ? { quietReplies: quiet } : {}),
    ...(previous?.quietSeenAt === undefined ? {} : { quietSeenAt: previous.quietSeenAt }),
    ...(settled.owed ? { reportOwed: true as const } : {}),
    ...(replies.length ? { replies, replySequence: sequence } : {}),
    ...(previous?.repliesSorted || !replies.length ? { repliesSorted: true as const } : {})
  }
  if (!replyId || known) {
    return latest
  }
  if (!settled.counted) {
    return { ...latest, quietReplies: [...quiet, { id: replyId, at }].slice(-QUIET_REPLY_LIMIT) }
  }
  if (replies.length === REPLY_HISTORY_LIMIT && at < replies[0]!.at) {
    return latest
  }
  return {
    ...latest,
    replySequence: sequence + 1,
    replyBaseline: previous?.replyBaseline ?? sequence,
    replies: [...replies, { id: replyId, at }].slice(-REPLY_HISTORY_LIMIT)
  }
}

/** Reading a reply reads every earlier one, counted or quiet. An unknown id moves nothing. */
export function withReadReply(turn: AgentSessionLastTurn, turnId: string): AgentSessionLastTurn {
  const replies = turn.replies ?? []
  const quietAt = turn.quietReplies?.find((entry) => entry.id === turnId)?.at
  const index =
    quietAt === undefined
      ? replies.findIndex((entry) => entry.id === turnId)
      : replies.findLastIndex((entry) => entry.at <= quietAt)
  const at = quietAt ?? replies[index]?.at
  if (at === undefined) {
    return turn
  }
  const seen = (turn.replySequence ?? replies.length) - replies.length + index + 1
  const movesReplies = index >= 0 && seen > (turn.replySeenThrough ?? 0)
  const movesQuiet = (turn.quietReplies?.length ?? 0) > 0 && at > (turn.quietSeenAt ?? -1)
  return movesReplies || movesQuiet
    ? {
        ...turn,
        ...(movesReplies ? { replySeenThrough: seen } : {}),
        ...(movesQuiet ? { quietSeenAt: at } : {})
      }
    : turn
}
