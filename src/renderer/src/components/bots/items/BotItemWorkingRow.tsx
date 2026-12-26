// The foot of an item's Activity while its bot works on the owner's latest comment: the bot's face and a
// quiet "Working on this…" on the bot card's surface. It is a live status, so a screen reader hears it
// come and go; the words shimmer only where motion is welcome.
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../../shared/bot-types'
import { BotAvatar } from '../BotAvatar'
import { CARD_TONE_CLASSES } from './BotItemActivityCard'

export function BotItemWorkingRow({ bot }: { bot: Bot }): React.JSX.Element {
  const t = useTranslate()
  return (
    // Opaque under the card, like every Activity card, so the rail never shows through.
    <div className="relative my-1.5 rounded-xl bg-[var(--bot-item-surface,var(--sidebar))]">
      <div
        role="status"
        aria-live="polite"
        data-item-activity-working=""
        className={cn(
          'flex min-w-0 items-center gap-2 rounded-xl px-3 py-2.5 motion-safe:animate-in motion-safe:fade-in-0',
          CARD_TONE_CLASSES.bot
        )}
      >
        <BotAvatar bot={bot} reactiveState="working" className="size-5 shrink-0 text-2xs" />
        <span className="min-w-0 truncate text-[12.5px] leading-[18px] text-muted-foreground shimmer shimmer-duration-2200 shimmer-steps-30">
          {t('bots.items.activity.working', 'Working on this…')}
        </span>
      </div>
    </div>
  )
}
