import type { journalDomainInputEligibility } from './journal-domain-input-eligibility'
import type { JournalSendAdmission } from './journal-send-admission'
import { isJournalSqlLatestFailedTurn } from './journal-sql-failed-turn-continuation'
import { readJournalDomainQueueStopState } from './journal-domain-queue-pauses'
import { journalQueueStopHolds } from './queued-messages/queued-message-pause-marks'
import { agentJournalSubmissionKey } from '../../../shared/agent-session/journal/agent-session-journal-item-key'
import type {
  AgentJournalRenderItem,
  AgentJournalAcceptanceReceipt
} from '../../../shared/agent-session/journal/agent-session-journal-types'
import { botTurnCommand } from '../../../shared/bots/bot-turn-intent'
import { journalDomainInputForItem } from './journal-domain-status-inputs'
import {
  SELECT_JOURNAL_DOMAIN_QUEUE_ROW,
  readJournalDomainQueueRow
} from './journal-domain-queue-rows'
import { JournalSqlScope } from './journal-sql-scope'
import type { QueuedMessageRow } from './queued-messages/queued-message-table'
import type Database from '../../sqlite/sync-database'

/** Claude names the provider echo. Codex can name the local operation directly. */
export function botTurnOpener(
  scope: JournalSqlScope,
  id: string | undefined,
  turnItemId: string | undefined
) {
  if (!id) {
    return
  }
  const alias = id.startsWith('knotport:')
    ? undefined
    : scope.db
        .prepare(
          'SELECT item_id FROM journal_item_aliases WHERE session_id=? AND epoch=? AND provider_item_id=?'
        )
        .get(...scope.prefix, id)
  const opener = journalDomainInputForItem(scope, alias ? String(alias.item_id) : id)
  if (
    !opener?.ownerBotId ||
    opener.dispatchState === 'rejected' ||
    (alias && opener.providerItemId !== id) ||
    (opener.answeredInTurn &&
      (opener.answeredInTurn.via !== 'start' || opener.answeredInTurn.turnItemId !== turnItemId))
  ) {
    return
  }
  return opener
}

/** Change delivery metadata alone, preserving draft identity, edit leases and queue placement. */
export function advanceBotCards(scope: JournalSqlScope, owner: string, from: string, to: string) {
  const changed: QueuedMessageRow[] = []
  const rows = scope.db
    .prepare(
      `${SELECT_JOURNAL_DOMAIN_QUEUE_ROW}
      WHERE session_id=? AND epoch=? AND state='waiting'
        AND json_extract(payload_json,'$.steerIntoTurnItemId')=?`
    )
    .all(...scope.prefix, from)
  for (const row of rows) {
    const { card } = readJournalDomainQueueRow(scope.sessionId, row)
    if (
      card.ownerBotId !== owner ||
      card.deliveryMode !== 'steer' ||
      card.targetSelection ||
      card.holdReason ||
      botTurnCommand(card.body)
    ) {
      continue
    }
    scope.db
      .prepare(
        "UPDATE journal_queue_cards SET payload_json=json_set(payload_json,'$.steerIntoTurnItemId',?) WHERE session_id=? AND epoch=? AND message_id=?"
      )
      .run(to, ...scope.prefix, card.messageId)
    changed.push({ ...card, steerIntoTurnItemId: to })
  }
  return changed
}

/** The turn or its receipt may arrive first. Resolve the provisional operation exactly once,
 * in the same journal event as the evidence. No provider can receive a provisional id. */
export function bindOpeningBotCards(
  db: Database.Database,
  target: { sessionId: string; epoch: string },
  items: readonly AgentJournalRenderItem[],
  receipts: readonly AgentJournalAcceptanceReceipt[]
) {
  const scope = new JournalSqlScope(db, target.sessionId, target.epoch)
  const changes: QueuedMessageRow[] = []
  const bind = (turnId: string, userId: string) => {
    const opener = botTurnOpener(scope, userId, turnId)
    if (opener?.ownerBotId) {
      changes.push(
        ...advanceBotCards(
          scope,
          opener.ownerBotId,
          agentJournalSubmissionKey(opener.clientMessageId),
          turnId
        )
      )
    }
  }
  for (const item of items) {
    if (
      item.body.kind === 'turn' &&
      item.body.userItemId &&
      (!item.turnScope || item.turnScope.kind === 'thread')
    ) {
      bind(item.itemId, item.body.userItemId)
    }
  }
  for (const receipt of receipts) {
    const row = db
      .prepare(
        'SELECT item_id FROM journal_items WHERE session_id=? AND epoch=? AND root=1 AND hidden=0 AND opener_item_id=? AND turn_id IS NOT NULL ORDER BY ordinal LIMIT 1'
      )
      .get(...scope.prefix, receipt.providerItemId)
    if (row) {
      bind(String(row.item_id), receipt.providerItemId)
    }
  }
  return changes
}

/** A provider may publish the terminal error before the lifecycle update. Such a turn is dying, so
 *  nothing more may join it. */
export function botTurnFailureReported(
  db: Database.Database,
  target: { sessionId: string; epoch: string },
  turnItemId: string
): boolean {
  return (
    db
      .prepare(`SELECT 1 FROM journal_items turn WHERE turn.session_id=? AND turn.epoch=?
          AND turn.item_id=? AND turn.lifecycle_state='running' AND EXISTS(
            SELECT 1 FROM journal_items report WHERE report.session_id=turn.session_id
            AND report.epoch=turn.epoch AND report.hidden=0 AND report.queue_failure_report_turn_item_id=turn.item_id)`)
      .get(target.sessionId, target.epoch, turnItemId) !== undefined
  )
}

/** Only Codex can change a running turn's options, and the host checks those against its child. */
export function botTurnOptionsDiffer(
  card: Pick<QueuedMessageRow, 'options'>,
  openingOptions: Readonly<Record<string, string>> | undefined
): boolean {
  return (
    openingOptions !== undefined &&
    Object.entries(card.options ?? {}).some(([key, value]) => openingOptions[key] !== value)
  )
}

type Eligibility = ReturnType<typeof journalDomainInputEligibility>

/** The owner's running turn a queued message of theirs may join, with the options it opened with. */
export type JournalBotTurn = {
  ownerBotId: string
  turnItemId: string
  openingOptions?: Readonly<Record<string, string>>
}

export function joinableBotTurn(
  state: Pick<
    Eligibility,
    'context' | 'record' | 'activeTurnItemId' | 'ownerBotId' | 'openingOptions'
  >
): JournalBotTurn | undefined {
  const { activeTurnItemId, ownerBotId } = state
  if (!activeTurnItemId || !ownerBotId) {
    return
  }
  const { scope } = state.context
  return botTurnFailureReported(scope.db, scope, activeTurnItemId)
    ? undefined
    : {
        ownerBotId,
        turnItemId: activeTurnItemId,
        ...(state.record?.provider === 'codex'
          ? {}
          : { openingOptions: state.openingOptions ?? {} })
      }
}

export function verifiedBotFailover(state: Eligibility, operation: JournalSendAdmission) {
  const move = operation.failover
  if (!move) {
    return
  }
  const { context } = state
  const failed = context.displayed(move.failedTurn)
  if (failed?.body.kind !== 'turn') {
    return
  }
  const opener = botTurnOpener(context.scope, failed.body.userItemId, move.failedTurn)
  if (opener?.ownerBotId !== move.ownerBotId || opener.dispatchState !== 'accepted') {
    return
  }
  const stop = readJournalDomainQueueStopState(context.scope.db, context.scope)
  if (
    journalQueueStopHolds(stop.marks, stop.latestAcceptedTurnSequence) ||
    !isJournalSqlLatestFailedTurn(context, move.failedTurn)
  ) {
    return 'superseded'
  }
  return move
}

export function verifiedBotTarget(
  state: Eligibility,
  operation: JournalSendAdmission,
  failedTurn?: string
) {
  const { input, steerIntoTurnItemId: target } = operation
  if (
    !target ||
    !operation.expectedEpoch ||
    !input.ownerBotId ||
    botTurnCommand(input.body) ||
    input.targetSelection ||
    state.record?.pendingProviderSwitch
  ) {
    return
  }
  if (state.activeTurnItemId) {
    if (
      state.opener?.ownerBotId === input.ownerBotId &&
      (target === state.activeTurnItemId ||
        target === state.opener.botContinuationOf ||
        target === agentJournalSubmissionKey(state.opener.clientMessageId))
    ) {
      return state.activeTurnItemId
    }
    return
  }
  if (failedTurn) {
    const prior = state.context.displayed(failedTurn)
    const opener =
      prior?.body.kind === 'turn'
        ? botTurnOpener(state.context.scope, prior.body.userItemId, failedTurn)
        : undefined
    if (
      target === failedTurn ||
      (opener && target === agentJournalSubmissionKey(opener.clientMessageId))
    ) {
      return failedTurn
    }
  }
  const opening =
    state.pending ??
    state.handover[0] ??
    botOpeningInFlight(state.context.scope, target, input.ownerBotId, input.fence)
  if (
    opening?.ownerBotId === input.ownerBotId &&
    !opening.steerIntoTurnItemId &&
    !opening.answeredInTurn &&
    opening.handoverRecorded &&
    opening.dispatchState !== 'rejected' &&
    (target === agentJournalSubmissionKey(opening.clientMessageId) ||
      target === opening.botContinuationOf)
  ) {
    return agentJournalSubmissionKey(opening.clientMessageId)
  }
  return undefined
}

/** Even a positive receipt can precede turn creation. This is a hold, never proof to inject. */
export function botOpeningInFlight(
  scope: JournalSqlScope,
  itemId: string,
  ownerBotId: string,
  fence?: number
) {
  if (!itemId.startsWith('knotport:') || fence === undefined) {
    return
  }
  const send = journalDomainInputForItem(scope, itemId)
  if (
    send?.ownerBotId !== ownerBotId ||
    send.fence !== fence ||
    send.dispatchState !== 'accepted' ||
    send.answeredInTurn ||
    !send.submittedSequence ||
    send.steerIntoTurnItemId
  ) {
    return
  }
  const later = scope.db
    .prepare(
      'SELECT 1 FROM journal_items WHERE session_id=? AND epoch=? AND hidden=0 AND root=1 AND turn_id IS NOT NULL AND sequence>? LIMIT 1'
    )
    .get(...scope.prefix, send.submittedSequence)
  return later ? undefined : send
}
