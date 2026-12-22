// A delivery that asked nothing: its card keeps a quiet way to send the result back, and the first one the
// owner ever opens says where to turn acceptance on.
import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotItem } from '../../../../../shared/bots/bot-items'
import { openBotSettings } from '../bot-settings-open'

const HINT_SEEN_KEY = 'knotport.bots.quiet-delivery-hint-seen'

/** The delivery that closed this item on its own, which the owner may still send back; null otherwise. */
export function botItemQuietDeliveryId(item: BotItem): string | null {
  const newest = item.deliveries?.at(-1)
  return item.status === 'done' && newest?.outcome === 'delivered' ? newest.deliveryId : null
}

export function BotItemRequestChangesButton({
  onRequestChanges
}: {
  onRequestChanges: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <button
      type="button"
      title={t('bots.items.delivery.requestChangesHint', 'Reopens the item and wakes the bot')}
      className="h-6 shrink-0 cursor-pointer rounded-md px-2 text-xs text-muted-foreground outline-none transition-colors hover:bg-foreground/5 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      onClick={onRequestChanges}
    >
      {t('bots.items.ask.requestChanges', 'Request changes')}
    </button>
  )
}

// Without storage the hint would come back on every item, so it never shows.
function hintUnseen(): boolean {
  try {
    return window.localStorage.getItem(HINT_SEEN_KEY) !== 'true'
  } catch {
    return false
  }
}

/** Shown on one item, once per install; it stays until dismissed or the item is left. */
export function BotItemQuietDeliveryHint({ bot }: { bot: Bot }): React.JSX.Element | null {
  const t = useTranslate()
  const [open, setOpen] = useState(hintUnseen)
  useEffect(() => {
    if (open) {
      try {
        window.localStorage.setItem(HINT_SEEN_KEY, 'true')
      } catch {
        // It can only show again.
      }
    }
  }, [open])
  if (!open) {
    return null
  }
  return (
    <div
      role="note"
      className="flex items-start gap-2 text-xs leading-[1.45] text-muted-foreground"
    >
      <p className="min-w-0 flex-1">
        {t(
          'bots.items.delivery.quietHint',
          '{{bot}} closes items when it delivers. To check results first, turn on “Ask me to accept deliveries” in its settings.',
          { bot: bot.name || t('bots.items.view.theBot', 'the bot') }
        )}{' '}
        <button
          type="button"
          className="rounded-sm font-medium text-foreground outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
          onClick={() => {
            setOpen(false)
            openBotSettings(bot.id)
          }}
        >
          {t('bots.items.delivery.openSettings', 'Open settings')}
        </button>
      </p>
      <button
        type="button"
        aria-label={t('bots.items.delivery.dismissHint', 'Dismiss hint')}
        className="flex size-5 shrink-0 items-center justify-center rounded-md outline-none hover:bg-foreground/5 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        onClick={() => setOpen(false)}
      >
        <X className="size-3" aria-hidden />
      </button>
    </div>
  )
}
