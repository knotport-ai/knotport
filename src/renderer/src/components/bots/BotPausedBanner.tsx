import React, { useState } from 'react'
import { Pause } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { FLOATING_GLASS_SURFACE } from '@/components/ui/floating-glass'
import { useTranslate } from '@/i18n/use-translate'
import { updateBot } from '@/lib/bot-catalog'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import { botErrorMessage } from './bot-presentation'

/** Above a paused bot's page until it is resumed. */
export function BotPausedBanner({ bot }: { bot: Bot }): React.JSX.Element {
  const t = useTranslate()
  const [resuming, setResuming] = useState(false)
  const resume = (): void => {
    setResuming(true)
    updateBot(bot, { paused: false })
      .catch((error: unknown) => toast.error(botErrorMessage(error)))
      .finally(() => setResuming(false))
  }
  return (
    // A slim glass notice centered above the page, in the S1 notice type.
    <div className="notification-card-stack flex shrink-0 justify-center px-3 pt-2">
      <div
        role="status"
        className={cn(
          'flex max-w-full items-center gap-2 rounded-full py-1 pr-1 pl-3 text-xs text-card-foreground',
          FLOATING_GLASS_SURFACE
        )}
      >
        <Pause className="size-3.5 shrink-0 text-status-warning" aria-hidden="true" />
        <p className="min-w-0 truncate">
          {t('bots.paused.banner', 'Paused. Nothing runs for you until you turn it back on.')}
        </p>
        <Button type="button" variant="ghost" size="xs" disabled={resuming} onClick={resume}>
          {t('bots.paused.resume', 'Resume')}
        </Button>
      </div>
    </div>
  )
}
