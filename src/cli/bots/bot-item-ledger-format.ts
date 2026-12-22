// `knotport bot item`: a delivery's revision as the write prints it, and the item's delivery and acceptance
// ledger as `show` prints it, so the bot sees which revision its owner accepted or sent back.
import {
  botItemDeliveryRevisionName,
  type BotItemDeliveryOutcome,
  type BotItemDeliveryRevision,
  type BotItemDeliveryRevisionMark
} from '../../shared/bots/bot-item-delivery-revision'

const OUTCOME_WORDS: Record<BotItemDeliveryOutcome, string> = {
  pending: 'waiting on your owner',
  accepted: 'accepted',
  'changes-requested': 'sent back',
  superseded: 'superseded',
  dismissed: 'dismissed without acceptance'
}

function markWords(mark: BotItemDeliveryRevisionMark): string[] {
  const at =
    mark.branch && mark.commit
      ? `${mark.branch} @ ${mark.commit}`
      : (mark.branch ?? mark.commit ?? null)
  return [...(mark.maturity ? [mark.maturity] : []), ...(at ? [at] : [])]
}

/** The line a delivery's write adds: which revision it recorded. */
export function deliveryWriteLine(
  delivery: BotItemDeliveryRevisionMark & { deliveryId: string }
): string {
  return [
    `Delivered ${botItemDeliveryRevisionName(delivery.rev)} (${delivery.deliveryId})`,
    ...markWords(delivery),
    "your owner's Accept closes the item"
  ].join(' · ')
}

function outcomeWords(revision: BotItemDeliveryRevision): string {
  if (revision.outcome === 'superseded' && revision.decision === 'accept') {
    return 'accepted, then superseded by newer work'
  }
  if (revision.outcome === 'changes-requested' && revision.decision === 'request_changes') {
    return 'changes requested'
  }
  return OUTCOME_WORDS[revision.outcome]
}

/** `show`'s ledger: one line per revision, oldest first. */
export function deliveryLedgerLines(
  deliveries: readonly BotItemDeliveryRevision[] | undefined
): string[] {
  if (!deliveries?.length) {
    return []
  }
  return [
    'Deliveries:',
    ...deliveries.map((revision) =>
      [
        `  ${botItemDeliveryRevisionName(revision.rev)} ${revision.deliveryId}`,
        ...markWords(revision),
        outcomeWords(revision)
      ].join(' · ')
    )
  ]
}
