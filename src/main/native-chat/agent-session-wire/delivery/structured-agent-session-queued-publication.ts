import {
  QUEUED_MESSAGE_PAUSED_SEND_FAILED,
  type AgentSessionQueueBatchBlock,
  type AgentSessionQueuedMessage,
  type AgentSessionQueuedMessagePausedReason,
  type AgentSessionQueuePause
} from '../../../../shared/agent-session/requests/agent-session-queued-message-wire'
import type { SqlAgentSessionJournal as AgentSessionJournal } from '../../agent-session-journal/journal-sql-store'
import type { QueuedMessageRow } from '../../agent-session-journal/queued-messages/queued-message-table'
import {
  queueBatchRevision,
  queuePauseLiftOnItsWay,
  visibleResumableQueuePause,
  type DerivedQueuePause
} from '../../agent-session-journal/queued-messages/queued-message-pause'
import { structuredQueuePauses } from './structured-agent-session-queued-pause'
import { journalSubmissionIsPersonal } from '../../agent-session-journal/submissions/journal-submission-fold'
import { isAgentSessionProviderSwitchReleased } from '../../../../shared/agent-session/lifecycle/provider-switch/agent-session-provider-switch-release'
import { queueBatchCompatibility } from '../../../../shared/agent-session/view/structured-agent-session-queue-batch'
import { queuedMessageShowsAsCard } from '../../../../shared/agent-session/view/structured-agent-session-queued-cards'
import { queuedMessageIsWaitingAgentMail } from '../../../../shared/agent-session/view/structured-agent-session-waiting-agent-mail'
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import type { AgentSessionJournalPosition } from '../../../../shared/agent-session/lifecycle/provider-switch/agent-session-provider-switch'
import { isBotGroupMemberSession } from '../../../../shared/bots/bot-group'
import type { QueueSendGate } from './structured-agent-session-queue-send-gate'
import type { QueuedMessageWait } from './structured-agent-session-queued-send-decision'
export { structuredQueueSendGate } from './structured-agent-session-queue-send-gate'

export type QueuePublication = {
  queuedMessages: AgentSessionQueuedMessage[]
  queuePause: AgentSessionQueuePause | null
  /** Bridge the turn-end/handoff gap with the drain’s next card. */
  nextQueuedMessageId: string | null
}

/** Waiting and returned rows only. `paused` is a per-card hold (a failed conversion); a person's
 *  Stop pauses the queue, published once beside it. */
function computePublishedQueuedMessages(
  rows: readonly QueuedMessageRow[]
): AgentSessionQueuedMessage[] {
  const published: AgentSessionQueuedMessage[] = []
  for (const row of rows) {
    if (row.state !== 'waiting' && row.state !== 'returned') {
      continue
    }
    const held = row.state === 'waiting' && row.holdReason !== null
    const steers =
      row.state === 'waiting' &&
      !held &&
      !row.ownerBotId &&
      row.deliveryMode === 'steer' &&
      row.unattended === false &&
      row.body.command === undefined
    let body = row.body
    let itemOwner = row.body.itemOwner
    if (itemOwner !== undefined) {
      const { itemOwner: extracted, ...wireBody } = row.body
      itemOwner = extracted
      body = wireBody
    }
    published.push({
      messageId: row.messageId,
      position: row.position,
      body,
      state: row.state,
      ...(itemOwner ? { itemOwner } : {}),
      ...(held ? { paused: true as const } : {}),
      // Unknown stored reasons remain plain holds.
      ...(held && isPublishedPausedReason(row.holdReason) ? { pausedReason: row.holdReason } : {}),
      ...(row.state === 'returned' ? { returnedReason: row.returnedReason } : {}),
      ...(row.state === 'returned' && row.returnedRejection
        ? { returnedRejection: row.returnedRejection }
        : {}),
      ...(steers ? { steers: true as const } : {})
    })
  }
  return published
}

function isPublishedPausedReason(
  reason: string | null
): reason is AgentSessionQueuedMessagePausedReason {
  return reason === QUEUED_MESSAGE_PAUSED_SEND_FAILED
}

type ListMemo = {
  key: string
  floor: string
  serialized: string
  list: AgentSessionQueuedMessage[]
  rows: QueuedMessageRow[]
  pauses: DerivedQueuePause[]
}
/** Stable identity avoids repeated serialization on token frames. */
const listMemos = new WeakMap<AgentSessionJournal, ListMemo>()
const publications = new WeakMap<AgentSessionJournal, QueuePublication>()
const batchSourceLists = new WeakMap<AgentSessionQueuedMessage[], AgentSessionQueuedMessage[]>()

/** A batch-only metadata change keeps the same image source relationships. */
export function queueBatchSourceList(cards: AgentSessionQueuedMessage[]) {
  return batchSourceLists.get(cards) ?? cards
}
const batchMemos = new WeakMap<
  AgentSessionQueuedMessage[],
  {
    paused: boolean
    switchedAt: AgentSessionJournalPosition | undefined
    pickAgent: string | undefined
    compatibility: AgentSessionQueueBatchBlock | undefined
    block: AgentSessionQueueBatchBlock | undefined
    list: AgentSessionQueuedMessage[]
  }
>()

function publishBatchBlock(
  { list, rows }: ListMemo,
  paused: boolean,
  record: Pick<AgentSessionRecord, 'provider' | 'providerSwitchedAt'> | null,
  currentBlock: AgentSessionQueueBatchBlock | undefined
): AgentSessionQueuedMessage[] {
  const first = list[0]
  if (!first?.batchRevision) {
    return list
  }
  const switchedAt = record?.providerSwitchedAt
  // Picks keep cards out of a batch only while switching is released.
  const pickAgent = isAgentSessionProviderSwitchReleased() ? record?.provider : undefined
  const prior = batchMemos.get(list)
  const same =
    prior &&
    prior.paused === paused &&
    prior.pickAgent === pickAgent &&
    prior.switchedAt?.epoch === switchedAt?.epoch &&
    prior.switchedAt?.sequence === switchedAt?.sequence
  let compatibility = prior?.compatibility
  if (!same) {
    const shown = new Set(
      list
        .filter(
          (card) => queuedMessageShowsAsCard(card, paused) && !queuedMessageIsWaitingAgentMail(card)
        )
        .map((card) => card.messageId)
    )
    compatibility = queueBatchCompatibility(
      rows.filter((row) => shown.has(row.messageId)),
      switchedAt,
      pickAgent
    ).block
  }
  const block = currentBlock ?? compatibility
  if (same && prior.block === block) {
    return prior.list
  }
  const next = !block
    ? list
    : prior?.block === block
      ? prior.list
      : [{ ...first, batchBlock: block }, ...list.slice(1)]
  if (next !== list) {
    batchSourceLists.set(next, list)
  }
  batchMemos.set(list, { paused, switchedAt, pickAgent, compatibility, block, list: next })
  return next
}

async function publishedQueueRows(journal: AgentSessionJournal): Promise<ListMemo> {
  const key = journal.queuedMessages.revision()
  const floor = JSON.stringify(journal.reopenFloor())
  const memo = listMemos.get(journal)
  if (memo && memo.key === key && memo.floor === floor) {
    return memo
  }
  const rows = await journal.queuedMessages.list()
  const pauses = await structuredQueuePauses(journal)
  const list = computePublishedQueuedMessages(rows)
  if (list.length >= 2) {
    list[0]!.batchRevision = queueBatchRevision(journal.physicalCursor().epoch, rows, pauses)
  }
  const serialized = JSON.stringify(list)
  const next = {
    key,
    floor,
    serialized,
    list: memo?.serialized === serialized ? memo.list : list,
    rows,
    pauses
  }
  listMemos.set(journal, next)
  return next
}

// Lease renewals change the journal revision without changing the cards. Cache only
// the projected list so the caller still sees the latest SQL rows and pauses.
const steerLists = new WeakMap<
  AgentSessionQueuedMessage[],
  { key: string; list: AgentSessionQueuedMessage[] }
>()
function withLiveSteers(
  memo: ListMemo,
  ids?: ReadonlySet<string>,
  blocked?: ReadonlyMap<string, QueuedMessageWait>
): ListMemo {
  if (!ids?.size && !blocked?.size) {
    return memo
  }
  const key = JSON.stringify([Array.from(ids ?? []), Array.from(blocked ?? [])])
  const cached = steerLists.get(memo.list)
  if (cached?.key === key) {
    return { ...memo, list: cached.list }
  }
  const list = memo.list.map((card) => {
    if (ids?.has(card.messageId)) {
      return { ...card, steers: true as const, botSteer: true as const }
    }
    const wait = blocked?.get(card.messageId)
    return wait ? { ...card, waitsForAgent: true as const, ...wait } : card
  })
  steerLists.set(memo.list, { key, list })
  return { ...memo, list }
}

/** Compare presence first, including unknown reasons. */
function sameQueuePause(
  previous: { reason?: string } | null,
  next: { reason?: string } | null
): boolean {
  return (previous === null) === (next === null) && previous?.reason === next?.reason
}

/** `inLane`: the caller already holds the chat's command lane, which is not reentrant. Null when
 *  live authority moved during the read. */
export async function readQueuePublication(
  journal: AgentSessionJournal,
  gate: QueueSendGate,
  inLane = false
): Promise<QueuePublication | null> {
  const read = async () => {
    const memo = await publishedQueueRows(journal)
    const { rows: cardRows, pauses } = memo
    const personal = { queue: { cards: new Map(cardRows.map((row) => [row.messageId, row])) } }
    const resumable = visibleResumableQueuePause(pauses, cardRows)
    // The input order indexes pending sends, so a held queue never rescans history.
    const input = await gate(journal, cardRows)
    if (!input) {
      return null
    }
    const { state } = input
    const sending = state.owedSendingSubmissions
    const pause =
      resumable &&
      !queuePauseLiftOnItsWay(
        resumable,
        sending,
        (submission) =>
          resumable.reason !== 'stopped' || journalSubmissionIsPersonal(personal, submission)
      )
        ? resumable
        : null
    const working = input.work.activeTurnId() !== null || state.owedEnteredSubmissions.length > 0
    const queuePause =
      pause?.reason === 'stopped' || (pause?.reason === 'failed' && !working)
        ? { reason: pause.reason }
        : null
    const nextQueuedMessageId = input.selected?.messageId ?? null
    const record = input.record
    const batchBlock =
      !record || record.pendingProviderSwitch
        ? 'unavailable'
        : isBotGroupMemberSession(record.sessionId)
          ? 'separate'
          : journal.queuedMessages.editLeases.hasActiveLease()
            ? 'editing'
            : undefined
    // Separate live presentation from persisted drafts so Stop and capability changes
    // can restore a card without leaving the same message in the transcript.
    const shown = withLiveSteers(
      memo,
      queuePause?.reason === 'stopped' ? undefined : input.steering,
      input.blockedActions
    )
    const queuedMessages = publishBatchBlock(shown, resumable !== null, record, batchBlock)
    const previous = publications.get(journal)
    if (
      previous &&
      previous.queuedMessages === queuedMessages &&
      sameQueuePause(previous.queuePause, queuePause) &&
      previous.nextQueuedMessageId === nextQueuedMessageId
    ) {
      return previous
    }
    const publication = { queuedMessages, queuePause, nextQueuedMessageId }
    publications.set(journal, publication)
    return publication
  }
  return inLane ? read() : journal.readInOrder(read)
}

/** Closing handles return no claim instead of failing streams/history reads. */
export async function tryReadQueuePublication(
  journal: AgentSessionJournal | undefined,
  gate: QueueSendGate,
  inLane = false
): Promise<QueuePublication | null | undefined> {
  try {
    return journal ? await readQueuePublication(journal, gate, inLane) : undefined
  } catch {
    return undefined
  }
}
