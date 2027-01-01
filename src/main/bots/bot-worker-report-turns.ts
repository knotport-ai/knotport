// What a chat's journal says became of a worker's report: the turn that took its mail, every turn that
// carried on from that one by itself, and what the owner was told in them after the mail was in.
import { isAgentSessionRestartContinuationMessage } from '../../shared/agent-session/lifecycle/stopping/agent-session-restart-continuation'
import { agentJournalSubmissionKey } from '../../shared/agent-session/journal/agent-session-journal-item-key'
import { orchestrationMailNotice } from '../../shared/agent-session/journal/agent-session-message-source'
import { isRootAgentJournalItem } from '../../shared/agent-session/journal/agent-session-journal-producer'
import {
  readAgentJournalTurn,
  readAgentJournalTurnOutcome
} from '../../shared/agent-session/lifecycle/records/agent-session-turn-record'
import type {
  AgentJournalRenderItem,
  AgentJournalSubmission,
  AgentJournalTurnLifecycle
} from '../../shared/agent-session/journal/agent-session-journal-types'
import { resolveDeliverableBotReply } from '../../shared/bot-quiet-result'
import { NATIVE_CHAT_USAGE_LIMIT_CONTINUE_MESSAGE } from '../../shared/native-chat/transcript/continuation/native-chat-usage-limit-cut'
import type { JournalSqlReads } from '../native-chat/agent-session-journal/journal-sql-reads'
import { isRootTurnRecord, turnMessages } from './bot-turn-messages'
import { assistantText } from './bot-turn-rows'

export type ReportJournal = {
  items: readonly AgentJournalRenderItem[]
  submissions: readonly AgentJournalSubmission[]
}

/** One turn of the chat: the messages it took, less Knotport's own "carry on", and what its own agent
 *  wrote, in journal order. */
export type ReportTurn = {
  itemId: string
  turn: AgentJournalTurnLifecycle
  messages: readonly AgentJournalRenderItem[]
  words: readonly AgentJournalRenderItem[]
  /** Nobody's new words opened it: the agent, or Knotport, carried on from the turn before. */
  carriesOn: boolean
}

export type ReportMail = {
  id: string
  /** When the chat's agent took it; null while it hasn't. */
  readAt: number | null
}

/** A reply the owner saw after the mail was in, and the turn that gave it. */
export type ReplyAfterReport = { text: string; turn: ReportTurn }

export type ReportFate = {
  /** `unread`: no turn took it; `running`: one that has it still runs; `silent`: they are over and the
   *  last said nothing the owner could read; `stopped`: its owner stopped the last; `replied`: they
   *  were told something in one, whatever it was about. */
  kind: 'unread' | 'running' | 'silent' | 'stopped' | 'replied'
  /** When its agent had it for sure; null while nothing says so. */
  receivedAt: number | null
  /** The turns that had it, first to last; none when no turn of this chat is known to. */
  turns: readonly ReportTurn[]
  replies: readonly ReplyAfterReport[]
}

/** The chat's turns since `since`, with the turn they began in. */
export async function readReportJournal(
  reads: Pick<JournalSqlReads, 'operationWindow'>,
  since: number
): Promise<ReportJournal> {
  const { snapshot } = await reads.operationWindow({ observedSince: since, turnShape: true })
  return { items: snapshot.items, submissions: snapshot.submissions }
}

export const mailIdsOf = ({ body }: Pick<AgentJournalRenderItem, 'body'>): string[] =>
  body.kind === 'message' && body.role === 'user'
    ? (orchestrationMailNotice(body.from)?.messages.map(({ messageId }) => messageId) ?? [])
    : []

const submissionOf = (
  item: AgentJournalRenderItem,
  submissions: readonly AgentJournalSubmission[]
): AgentJournalSubmission | undefined =>
  submissions.find(
    (send) =>
      item.itemId === agentJournalSubmissionKey(send.clientMessageId) ||
      item.itemId === send.providerItemId
  )

/** Knotport's own "carry on" after a restart, a usage limit or a change of agent. */
function asksToCarryOn(
  item: AgentJournalRenderItem,
  submissions: readonly AgentJournalSubmission[]
): boolean {
  const text = assistantText(item) ?? ''
  const send = submissionOf(item, submissions)
  return (
    isAgentSessionRestartContinuationMessage(text) ||
    text === NATIVE_CHAT_USAGE_LIMIT_CONTINUE_MESSAGE ||
    send?.usageLimitContinuation !== undefined ||
    send?.botContinuationOf !== undefined
  )
}

const steeredInto = (item: AgentJournalRenderItem): string | null =>
  item.turnScope?.kind === 'turn' ? item.turnScope.turnItemId : null

export function reportTurns({ items, submissions }: ReportJournal): ReportTurn[] {
  const records = items.filter(isRootTurnRecord)
  const taken = turnMessages(items, submissions, records)
  const words = new Map<string, AgentJournalRenderItem[]>(records.map((row) => [row.itemId, []]))
  let at: string | null = null
  for (const item of items) {
    if (words.has(item.itemId)) {
      at = item.itemId
    } else if (
      item.body.kind === 'message' &&
      item.body.role === 'assistant' &&
      isRootAgentJournalItem(item)
    ) {
      words.get(steeredInto(item) ?? at ?? '')?.push(item)
    }
  }
  return records.flatMap((record, index) => {
    const turn = readAgentJournalTurn(record.body)
    const messages = taken[index]!
    const openers = messages.filter((message) => steeredInto(message) !== record.itemId)
    return turn
      ? [
          {
            itemId: record.itemId,
            turn,
            messages: messages.filter((message) => !asksToCarryOn(message, submissions)),
            words: words.get(record.itemId)!,
            carriesOn: openers.every((opener) => asksToCarryOn(opener, submissions))
          }
        ]
      : []
  })
}

type Taken = {
  at: number
  receivedAt: number | null
  after: (item: AgentJournalRenderItem) => boolean
}

/** When a turn began, as far as its record says. */
export const turnBeganAt = ({ turn }: ReportTurn): number | null =>
  turn.startedAt ?? turn.requestedAt ?? null

/** When mail sent into a running turn was on its agent's desk: once the agent accepted it, or read it
 *  itself. Null when neither is known, also for a send nobody knows the end of. */
function reachedAgentAt(
  send: AgentJournalSubmission | undefined,
  { readAt }: ReportMail
): number | null {
  return (send?.dispatchState === 'accepted' ? send.resolvedAt : null) ?? readAt
}

/** The turn that took this mail and which of its rows came after: by the mail's own row, or, for mail
 *  the agent read itself, by when it did. */
function takenBy(
  turns: readonly ReportTurn[],
  { submissions }: ReportJournal,
  mail: ReportMail
): Taken | null {
  for (let at = turns.length - 1; at >= 0; at--) {
    const row = turns[at]!.messages.find((message) => mailIdsOf(message).includes(mail.id))
    if (row) {
      const isLater = (item: AgentJournalRenderItem): boolean => item.sequence > row.sequence
      if (steeredInto(row) === null) {
        // Mail that opened the turn was there from its start.
        return { at, receivedAt: turnBeganAt(turns[at]!), after: isLater }
      }
      const since = reachedAgentAt(submissionOf(row, submissions), mail)
      return {
        at,
        receivedAt: since,
        after: (item) => since !== null && isLater(item) && item.observedAt >= since
      }
    }
  }
  const { readAt } = mail
  if (readAt === null) {
    return null
  }
  const at = turns.findLastIndex(
    (one) =>
      (turnBeganAt(one) ?? Infinity) <= readAt &&
      // A turn cut short by a crash may not say when.
      (one.turn.completedAt === undefined || one.turn.completedAt >= readAt)
  )
  return at === -1 ? null : { at, receivedAt: readAt, after: (item) => item.observedAt >= readAt }
}

/** What the owner could read once the turn was over; words of one that failed are its error. */
function replyIn(turn: ReportTurn, after: Taken['after']): ReplyAfterReport | null {
  const outcome = readAgentJournalTurnOutcome(turn.turn)
  if (turn.turn.state !== 'completed' || outcome === 'failure' || outcome === 'cancellation') {
    return null
  }
  const text = resolveDeliverableBotReply(assistantText(turn.words.findLast(after)) ?? '')
  return text === null ? null : { text, turn }
}

const wasStopped = ({ turn }: ReportTurn): boolean =>
  readAgentJournalTurnOutcome(turn) === 'cancellation' && turn.steered !== true

export function reportFate(
  journal: ReportJournal,
  turns: readonly ReportTurn[],
  mail: ReportMail
): ReportFate {
  const taken = takenBy(turns, journal, mail)
  if (!taken) {
    // Its row is in the chat with no turn yet: the agent is being handed it.
    const handing = journal.items.some(
      (item) =>
        mailIdsOf(item).includes(mail.id) &&
        ['pending', 'accepted'].includes(
          submissionOf(item, journal.submissions)?.dispatchState ?? ''
        )
    )
    return {
      kind: handing ? 'running' : mail.readAt === null ? 'unread' : 'silent',
      receivedAt: mail.readAt,
      turns: [],
      replies: []
    }
  }
  let end = taken.at + 1
  while (turns[end]?.carriesOn) {
    end++
  }
  const had = turns.slice(taken.at, end)
  const last = had.at(-1)!
  const replies = had.flatMap((turn) => replyIn(turn, taken.after) ?? [])
  return {
    kind:
      last.turn.state === 'running'
        ? 'running'
        : replies.length > 0
          ? 'replied'
          : wasStopped(last)
            ? 'stopped'
            : 'silent',
    receivedAt: taken.receivedAt,
    turns: had,
    replies
  }
}
