import { useTranslate } from '@/i18n/use-translate'
import {
  botItemOwnerActionLabel,
  type BotItemOwnerActionKind
} from '../../../../../shared/bots/bot-item-owner-action'
import { BotItemStatusGlyph } from './BotItemStatusGlyph'

/** Beside the asker's name while its question waits: what kind of answer it needs. */
export function BotItemNeedsYouTag({
  intent,
  delivery = false
}: {
  intent: BotItemOwnerActionKind | null
  /** A delivery for the owner's acceptance: Accept closes the item. */
  delivery?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const label = intent
    ? botItemOwnerActionLabel(intent, t, delivery)
    : t('bots.items.status.needsYou', 'Needs you')
  return (
    <span
      data-owner-action-intent={intent ?? 'legacy'}
      data-owner-action-delivery={delivery ? 'true' : undefined}
      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap py-px text-2xs font-medium leading-4 text-agent-question-text not-dark:in-data-[item-activity-tone=owner-action]:[--agent-question-text:var(--color-orange-800)]"
    >
      <BotItemStatusGlyph status="needs_you" />
      {label}
    </span>
  )
}
