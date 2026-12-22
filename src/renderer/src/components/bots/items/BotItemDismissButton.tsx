import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'

/** Clears a question or a delivery from Needs you without answering it. It takes no digit key: those
 *  answer. */
export function BotItemDismissButton({
  onDismiss,
  className
}: {
  onDismiss: () => void
  className?: string
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <button
      type="button"
      title={t('bots.items.dismiss.hint', 'Clears it without notifying the bot')}
      className={cn(
        'h-6 shrink-0 cursor-pointer rounded-md px-2 text-xs text-muted-foreground outline-none transition-colors hover:bg-foreground/5 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 in-data-[item-activity-tone=owner-action]:text-foreground/65 in-data-[item-activity-tone=owner-action]:hover:text-foreground',
        className
      )}
      onClick={onDismiss}
    >
      {t('bots.items.dismiss.action', 'Dismiss')}
    </button>
  )
}
