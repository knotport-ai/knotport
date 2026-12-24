import { BellOff } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'

/** The bell-off mark of a workspace, bot or chat the user muted. */
export function MutedIndicator(): React.JSX.Element {
  const t = useTranslate()
  const label = t('auto.components.sidebar.WorktreeCard.notificationsMuted', 'Notifications muted')
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          role="img"
          aria-label={label}
          tabIndex={0}
          data-worktree-card-muted-indicator=""
          className="inline-flex size-4 shrink-0 items-center justify-center text-muted-foreground/70"
        >
          <BellOff className="size-3" aria-hidden="true" />
        </span>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}
