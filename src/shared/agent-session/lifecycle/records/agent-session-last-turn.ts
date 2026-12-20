import {
  isAgentTurnOutcome,
  type AgentTurnOutcome
} from '../../../agent-status/lifecycle/agent-turn-outcome'

export type ReplyTurn = { id: string; at: number }
export const REPLY_HISTORY_LIMIT = 1024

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
    (!('replyId' in value) || typeof value.replyId === 'string') &&
    (!('replies' in value) ||
      (Array.isArray(value.replies) &&
        value.replies.length <= REPLY_HISTORY_LIMIT &&
        value.replies.every(
          (item) => typeof item?.id === 'string' && Number.isSafeInteger(item.at)
        ))) &&
    (!('prompt' in value) || isPreview(value.prompt)) &&
    (!('reply' in value) || isPreview(value.reply))
  )
}

function isPreview(value: unknown): boolean {
  return (
    value === undefined ||
    (typeof value === 'string' && value.length <= AGENT_SESSION_TURN_PREVIEW_CHARS)
  )
}

// Merge inside the serialized record update. Two completions can precede the next renderer read.
export function withReplyHistory(
  previous: AgentSessionLastTurn | undefined,
  turn: AgentSessionLastTurn
): AgentSessionLastTurn {
  const { replyId, at } = turn
  const replies = previous?.replies ?? []
  const sequence = previous?.replySequence ?? replies.length
  const latest = {
    ...turn,
    ...(previous?.replySeenThrough ? { replySeenThrough: previous.replySeenThrough } : {}),
    ...(previous?.replyBaseline === undefined ? {} : { replyBaseline: previous.replyBaseline })
  }
  if (
    !replyId ||
    (replies.length === REPLY_HISTORY_LIMIT && at < replies[0]!.at) ||
    replies.some((entry) => entry.id === replyId)
  ) {
    return replies.length ? { ...latest, replies, replySequence: sequence } : latest
  }
  return {
    ...latest,
    replySequence: sequence + 1,
    replyBaseline: previous?.replyBaseline ?? sequence,
    replies: [...replies, { id: replyId, at }].slice(-REPLY_HISTORY_LIMIT)
  }
}
