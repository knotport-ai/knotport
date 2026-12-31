import { QueuedMessageNotConsumableError } from './queued-messages/queued-message-consume-error'
import { botTurnCommand } from '../../../shared/bots/bot-turn-intent'
import type Database from '../../sqlite/sync-database'
import { botTurnOptionsDiffer, joinableBotTurn } from './journal-bot-turn-binding'
import { journalDomainPublicCursor } from './journal-domain-context-replacement'
import { journalDomainInputEligibility } from './journal-domain-input-eligibility'
import type { JournalCurrentWorkAuthority } from './journal-observer-read'
import { JournalSqlScope } from './journal-sql-scope'
import {
  isUnsettledQueuedMessage,
  type QueuedMessageRow
} from './queued-messages/queued-message-table'

/** The bot, conversation and turn the owner's Send was checked against. */
export type JournalBotSteer = { ownerBotId: string; epoch: string; turnItemId: string }

/**
 * The card bound to the owner's running turn, or null when it may not join. Everything the journal
 * knows is read again here, in the transaction that hands the card over: a turn that ended, failed,
 * was replaced or belongs to someone else, a new conversation or an open request all refuse. The
 * provider hand-over checks the live agent once more.
 */
function journalBotSteerCard(
  db: Database.Database,
  target: { sessionId: string; epoch: string },
  authority: JournalCurrentWorkAuthority,
  card: QueuedMessageRow,
  bot: JournalBotSteer
): QueuedMessageRow | null {
  if (
    !isUnsettledQueuedMessage(card) ||
    card.botIdleOnly ||
    card.ownerBotId !== bot.ownerBotId ||
    card.targetSelection ||
    botTurnCommand(card.body)
  ) {
    return null
  }
  const head = db
    .prepare('SELECT last_sequence FROM journal_chat_state WHERE session_id=? AND epoch=?')
    .get(target.sessionId, target.epoch)
  if (
    !head ||
    journalDomainPublicCursor(db, target, Number(head.last_sequence)).epoch !== bot.epoch
  ) {
    return null
  }
  const state = journalDomainInputEligibility(
    new JournalSqlScope(db, target.sessionId, target.epoch),
    authority
  )
  if (state.blocked || state.prompts.length > 0 || state.record?.pendingProviderSwitch) {
    return null
  }
  const turn = joinableBotTurn(state)
  return turn?.ownerBotId === bot.ownerBotId &&
    turn.turnItemId === bot.turnItemId &&
    !botTurnOptionsDiffer(card, turn.openingOptions)
    ? { ...card, deliveryMode: 'steer', steerIntoTurnItemId: turn.turnItemId, holdReason: null }
    : null
}

/** The card as the owner's own Send hands it over. A bot's message joins the running turn only
 *  through the checks above, whatever turn it named before; sent without them it opens a turn of
 *  its own. A refusal throws, so the command writes nothing. */
export function journalManualSendCard(
  db: Database.Database,
  target: { sessionId: string; epoch: string },
  authority: JournalCurrentWorkAuthority | undefined,
  card: QueuedMessageRow,
  send: { expect: 'waiting' | 'returned'; joins?: JournalBotSteer }
): QueuedMessageRow {
  if (send.joins) {
    const bound = authority && journalBotSteerCard(db, target, authority, card, send.joins)
    if (!bound) {
      throw new QueuedMessageNotConsumableError(card.messageId, send.expect)
    }
    return bound
  }
  if (!card.ownerBotId || !card.steerIntoTurnItemId) {
    return card
  }
  const { steerIntoTurnItemId: _named, ...own } = card
  return { ...own, deliveryMode: 'queue' }
}
