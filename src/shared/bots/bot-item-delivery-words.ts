// A delivery's revision and how far its work got, as people read them beside a delivery and in an item's
// ledger: "Local only · v2", "v1 Changes requested". The desktop and the phone both say it here.
import type {
  BotItemDeliveryMaturity,
  BotItemDeliveryRevision,
  BotItemDeliveryRevisionMark
} from './bot-item-delivery-revision'
import { botItemSupersededByOf } from './bot-item-supersedes'

type Translate = (key: string, fallback: string, values?: Record<string, unknown>) => string

/** Null for `none`: a delivery that is no code change has no git maturity to show. */
export function botItemDeliveryMaturityName(
  maturity: BotItemDeliveryMaturity,
  t: Translate
): string | null {
  switch (maturity) {
    case 'local-only':
      return t('bots.items.delivery.maturity.localOnly', 'Local only')
    case 'pushed':
      return t('bots.items.delivery.maturity.pushed', 'Pushed')
    case 'pr-open':
      return t('bots.items.delivery.maturity.prOpen', 'PR open')
    case 'merged':
      return t('bots.items.delivery.maturity.merged', 'Merged')
    case 'none':
      return null
  }
}

export function botItemDeliveryRevisionLabel(rev: number, t: Translate): string {
  return t('bots.items.delivery.revision', 'v{{rev}}', { rev })
}

/** "Local only · v2", or "v2" when the delivery said nothing of its maturity or is no code change. */
export function botItemDeliveryMarkText(mark: BotItemDeliveryRevisionMark, t: Translate): string {
  const maturity = mark.maturity ? botItemDeliveryMaturityName(mark.maturity, t) : null
  const rev = botItemDeliveryRevisionLabel(mark.rev, t)
  return maturity ? `${maturity} · ${rev}` : rev
}

/** Where a revision stands, in a word or two: what the ledger shows after its `v1`. */
export function botItemDeliveryOutcomeName(
  revision: Pick<BotItemDeliveryRevision, 'outcome' | 'decision'>,
  t: Translate
): string {
  switch (revision.outcome) {
    case 'pending':
      return t('bots.items.delivery.outcome.pending', 'Waiting for you')
    case 'accepted':
      return t('bots.items.delivery.outcome.accepted', 'Accepted')
    case 'changes-requested':
      return revision.decision === 'answer'
        ? t('bots.items.delivery.outcome.answered', 'Answered')
        : t('bots.items.delivery.outcome.changesRequested', 'Changes requested')
    case 'superseded':
      return t('bots.items.delivery.outcome.superseded', 'Superseded')
    case 'dismissed':
      return t('bots.items.delivery.outcome.dismissed', 'Dismissed')
    case 'delivered':
      return t('bots.items.delivery.outcome.delivered', 'Delivered')
  }
}

/** The move a revision made, after its actor's name in an item's activity: the owner accepted it, sent it
 *  back, or dismissed it, as they can a question; the bot delivered it quietly, or
 *  replaced the item with another. Null for any other move. */
export function botItemDeliveryDecisionWords(
  data: Record<string, unknown>,
  t: Translate
): string | null {
  const rev =
    typeof data.rev === 'number' && Number.isSafeInteger(data.rev) && data.rev > 0
      ? botItemDeliveryRevisionLabel(data.rev, t)
      : null
  if (data.to === 'done' && data.cause === 'accept') {
    return rev
      ? t('bots.items.activity.acceptedRevision', 'accepted {{rev}} and marked it done', { rev })
      : t('bots.items.activity.accepted', 'accepted this and marked it done')
  }
  if (data.to === 'done' && data.cause === 'delivered') {
    return rev
      ? t('bots.items.activity.deliveredRevision', 'delivered {{rev}} and closed this', { rev })
      : t('bots.items.activity.delivered', 'delivered this and closed it')
  }
  const by = botItemSupersededByOf(data)
  if (by) {
    return t('bots.items.activity.supersededBy', 'superseded this with #{{number}}', {
      number: by.number
    })
  }
  if (data.cause === 'dismissed') {
    if (data.to !== 'done') {
      return t('bots.items.activity.dismissedQuestion', 'dismissed the question')
    }
    return rev
      ? t('bots.items.activity.dismissedRevision', 'dismissed {{rev}} and closed it', { rev })
      : t('bots.items.activity.dismissed', 'dismissed this and closed it')
  }
  if (data.effect === 'request_changes') {
    return rev
      ? t('bots.items.activity.requestedChanges', 'requested changes on {{rev}}', { rev })
      : t('bots.items.activity.requestedChangesPlain', 'requested changes')
  }
  return null
}
