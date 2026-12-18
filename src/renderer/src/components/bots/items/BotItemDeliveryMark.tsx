// A delivery's revision and how far its work got, in quiet tonal text beside "Ready for your acceptance"
// and on the delivery in Activity ("Local only · v2"), and an item's revision trail under its header
// ("v1 Changes requested → v2 Accepted"). Borderless: a dot carries the tone, never a badge.
import type {
  BotItemDeliveryMaturity,
  BotItemDeliveryRevision,
  BotItemDeliveryRevisionMark
} from '../../../../../shared/bots/bot-item-delivery-revision'
import {
  botItemDeliveryMarkText,
  botItemDeliveryMaturityName,
  botItemDeliveryOutcomeName,
  botItemDeliveryRevisionLabel
} from '../../../../../shared/bots/bot-item-delivery-words'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'

/** Unpushed work catches the eye; merged reads as settled; the rest stay neutral. */
const MATURITY_DOT: Record<BotItemDeliveryMaturity, string | null> = {
  'local-only': 'size-1.5 shrink-0 rounded-full bg-status-dot-warning',
  pushed: 'size-1.5 shrink-0 rounded-full bg-status-dot-neutral',
  'pr-open': 'size-1.5 shrink-0 rounded-full bg-status-dot-neutral',
  merged: 'size-1.5 shrink-0 rounded-full bg-status-dot-success',
  none: null
}

/** What the delivery names as handed over, for the mark's tooltip. */
function fingerprint(mark: BotItemDeliveryRevisionMark): string | undefined {
  if (mark.branch && mark.commit) {
    return `${mark.branch} @ ${mark.commit}`
  }
  return mark.branch ?? mark.commit
}

export function BotItemDeliveryMark({
  revision,
  className
}: {
  revision: BotItemDeliveryRevisionMark
  className?: string
}): React.JSX.Element {
  const t = useTranslate()
  const dot = revision.maturity ? MATURITY_DOT[revision.maturity] : null
  return (
    <span
      data-bot-item-delivery-rev={revision.rev}
      data-bot-item-delivery-maturity={revision.maturity}
      title={fingerprint(revision)}
      className={cn(
        'inline-flex min-w-0 shrink-0 items-center gap-1 whitespace-nowrap text-2xs font-normal leading-4',
        revision.maturity === 'local-only' ? 'text-status-warning-text' : 'text-muted-foreground',
        className
      )}
    >
      {dot ? <span aria-hidden className={dot} /> : null}
      {botItemDeliveryMarkText(revision, t)}
    </span>
  )
}

/** The item's revisions, oldest first, each with where the owner's answer left it. */
export function BotItemDeliveryTrail({
  deliveries
}: {
  deliveries: readonly BotItemDeliveryRevision[]
}): React.JSX.Element | null {
  const t = useTranslate()
  const newest = deliveries.at(-1)
  if (!newest) {
    return null
  }
  // The newest revision's maturity closes the trail: how far the work the owner decides on got.
  const maturity = newest.maturity ? botItemDeliveryMaturityName(newest.maturity, t) : null
  const dot = newest.maturity ? MATURITY_DOT[newest.maturity] : null
  return (
    <p
      data-bot-item-delivery-trail=""
      aria-label={t('bots.items.delivery.trail', 'Deliveries')}
      className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-2xs leading-4 text-muted-foreground"
    >
      {deliveries.map((revision, index) => (
        <span
          key={revision.deliveryId}
          data-bot-item-delivery-outcome={revision.outcome}
          className="inline-flex min-w-0 items-center gap-1.5"
        >
          {index > 0 ? <span aria-hidden>→</span> : null}
          <span className={revision === newest ? 'text-foreground' : undefined}>
            {botItemDeliveryRevisionLabel(revision.rev, t)}{' '}
            {botItemDeliveryOutcomeName(revision, t)}
          </span>
        </span>
      ))}
      {maturity ? (
        <span
          data-bot-item-delivery-maturity={newest.maturity}
          title={fingerprint(newest)}
          className={cn(
            'inline-flex items-center gap-1',
            newest.maturity === 'local-only' ? 'text-status-warning-text' : undefined
          )}
        >
          <span aria-hidden>·</span>
          {dot ? <span aria-hidden className={dot} /> : null}
          {maturity}
        </span>
      ) : null}
    </p>
  )
}
