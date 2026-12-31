import type { AgentSessionQueuedMessageWaitReason } from '../../../../shared/agent-session/requests/agent-session-queued-message-wire'
import { queuedMessageWaitText } from '../../../../shared/agent-session/view/queued-message-send-availability'
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import { isBotGroupMemberSession } from '../../../../shared/bots/bot-group'
import { copyJournalCurrentWorkAuthority } from '../../agent-session-journal/journal-observer-read'
import type { SqlAgentSessionJournal as AgentSessionJournal } from '../../agent-session-journal/journal-sql-store'
import type { JournalSubmissionConsume } from '../../agent-session-journal/journal-store-contracts'
import type { QueuedMessageRow } from '../../agent-session-journal/queued-messages/queued-message-table'
import type { contextStructuredAgentSessionCurrentWork } from '../observations/structured-agent-session-current-work'
import { captureHostStructuredAgentSessionWork } from '../observations/structured-agent-session-read-work'
import type { StructuredAgentSessionMutationContext } from '../operations/structured-agent-session-mutation-context'
import {
  structuredQueuedMessageSteerBlock,
  structuredQueueKnownHold,
  type StructuredQueueSteeringInput
} from './structured-agent-session-queue-steering'

/** The owner pressing Send in their direct chat with a bot. `verify` asks again right before a write. */
export type QueuedSendOwner = { botId: string; verify: () => boolean }

/** Why a manual send can't go in now, and whether pressing Send still does something. */
export type QueuedMessageWait = {
  waitReason: AgentSessionQueuedMessageWaitReason
  sendWhenReady?: true
}

const PASSING: ReadonlySet<AgentSessionQueuedMessageWaitReason> = new Set([
  'starting',
  'options',
  'agent'
])
// A card picked for another agent waits for the turn to end, but not past these.
const OUTRANKS_PICK: ReadonlySet<AgentSessionQueuedMessageWaitReason> = new Set([
  'switching',
  'stopping',
  'command'
])

/** The card waits only for something that ends by itself. A bot's message never joins a turn that
 *  runs with other settings, so for it that is no short wait. */
export function queuedMessageWaitPasses(
  card: QueuedMessageRow,
  reason: AgentSessionQueuedMessageWaitReason
): boolean {
  return (
    card.state === 'waiting' &&
    !card.body.command &&
    PASSING.has(reason) &&
    !(reason === 'options' && (card.ownerBotId || card.botIdleOnly))
  )
}

/** Offer Send-when-ready only where the host would change the card: release its hold, or let an
 *  ordinary card join the running turn. Bot cards join only a turn they are bound to. */
export function queuedMessageWait(
  card: QueuedMessageRow,
  waitReason: AgentSessionQueuedMessageWaitReason
): QueuedMessageWait {
  const joinsLater =
    waitReason !== 'agent' && !card.ownerBotId && !card.botIdleOnly && card.deliveryMode !== 'steer'
  return queuedMessageWaitPasses(card, waitReason) && (card.holdReason !== null || joinsLater)
    ? { waitReason, sendWhenReady: true }
    : { waitReason }
}

/** The card as it would stand once bound to this turn, for asking whether the agent could take it. */
function queuedCardBoundTo(card: QueuedMessageRow, turnItemId: string): QueuedMessageRow {
  return { ...card, deliveryMode: 'steer', steerIntoTurnItemId: turnItemId, holdReason: null }
}

/** What keeps a card out of the running turn, for publication and Send alike. A bot's message is
 *  asked about as bound to `botTurnItemId`, the owner's turn it may join, never to one it named
 *  before; without such a turn it can't go in. */
export function queuedSendBlock(
  input: StructuredQueueSteeringInput,
  card: QueuedMessageRow,
  picksOtherAgent: boolean,
  botTurnItemId: string | undefined
): AgentSessionQueuedMessageWaitReason | null {
  const joins = card.ownerBotId !== undefined && botTurnItemId !== undefined
  const block = structuredQueuedMessageSteerBlock(
    input,
    joins ? queuedCardBoundTo(card, botTurnItemId) : card
  )
  if (picksOtherAgent) {
    return block && OUTRANKS_PICK.has(block) ? block : 'agent'
  }
  if (card.ownerBotId && !joins && (block === null || block === 'turn')) {
    return input.work?.activeTurn() ? 'turn' : 'starting'
  }
  return block
}

export type QueuedSendDecision =
  /** Hand it over; `joins` when it goes into a bot owner's running turn. */
  | { kind: 'now'; joins?: JournalSubmissionConsume['joins'] }
  /** Mark it, so it goes once the agent can take it. */
  | { kind: 'when-ready' }
  /** It already goes by itself; nothing to change. */
  | { kind: 'waits' }
  | { kind: 'refused'; reason: string }

/** What one press of Send may do. Only `now` and `when-ready` let the caller change the card. */
export async function decideQueuedSend(
  context: StructuredAgentSessionMutationContext,
  chat: { sessionId: string; journal: AgentSessionJournal },
  press: {
    record: AgentSessionRecord | null
    work: Awaited<ReturnType<typeof contextStructuredAgentSessionCurrentWork>>
    card: QueuedMessageRow
    picksOtherAgent: boolean
    owner: QueuedSendOwner | undefined
  }
): Promise<QueuedSendDecision> {
  const { sessionId, journal } = chat
  const { record, work, card, picksOtherAgent, owner } = press
  const child = context.sessions.get(sessionId)?.child
  const busy = work.working()
  // An idle chat takes the message, unless its agent is changing or still closing.
  if (!busy && !structuredQueueKnownHold({ record, work, child, stopping: false })) {
    return { kind: 'now' }
  }
  if (
    busy &&
    card.ownerBotId &&
    (owner?.botId !== card.ownerBotId || isBotGroupMemberSession(sessionId) || !owner.verify())
  ) {
    return { kind: 'refused', reason: 'Only the owner can send this message while the bot works.' }
  }
  const input = {
    record,
    work,
    child,
    stopping: await context.readStopping(sessionId),
    adapter: context.deps.adapter
  }
  const turnItemId = card.ownerBotId ? work.activeTurn()?.item.itemId : undefined
  const block = queuedSendBlock(input, card, picksOtherAgent, turnItemId)
  if (block) {
    if (queuedMessageWait(card, block).sendWhenReady) {
      return { kind: 'when-ready' }
    }
    return queuedMessageWaitPasses(card, block)
      ? { kind: 'waits' }
      : {
          kind: 'refused',
          reason: `${queuedMessageWaitText({ waitReason: block }, (_key, words) => words)}.`
        }
  }
  if (!card.ownerBotId || !owner || !turnItemId) {
    return { kind: 'now' }
  }
  const live = () => {
    const session = context.sessions.get(sessionId)
    const joins =
      session?.journal === journal &&
      owner.verify() &&
      queuedSendBlock(
        { ...input, record: context.deps.store.getRecord(sessionId), child: session.child },
        card,
        false,
        turnItemId
      ) === null
    return joins
      ? copyJournalCurrentWorkAuthority(
          captureHostStructuredAgentSessionWork(
            { store: context.deps.store, sessions: context.sessions },
            sessionId,
            journal
          )
        )
      : null
  }
  return {
    kind: 'now',
    joins: { turn: { ownerBotId: owner.botId, epoch: work.cursor.epoch, turnItemId }, live }
  }
}
