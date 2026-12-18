// Quiet, minimal-border header toggle for Private Copilot in Group and 1:1 People chats.
import { Pause } from 'lucide-react'
import { CopilotBotIcon } from '@/components/icons/CopilotBotIcon'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import './private-copilot-header-toggle.css'

export function PrivateCopilotHeaderToggle({
  enabled,
  paused,
  pendingCount,
  open,
  disabled = false,
  onToggle
}: {
  enabled: boolean
  paused: boolean
  pendingCount: number
  open: boolean
  disabled?: boolean
  onToggle: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const label = enabled
    ? paused
      ? t('privateCopilot.header.paused', 'Your Copilot paused')
      : t('privateCopilot.header.active', 'Your Copilot active (only visible to you)')
    : t('privateCopilot.header.off', 'Your Copilot (off)')

  const variant =
    enabled && !paused ? 'theme-accent' : enabled || open ? 'secondary' : 'ghost-muted'

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant={variant}
          size="xs-compact"
          disabled={disabled}
          aria-label={label}
          aria-pressed={enabled || open}
          data-private-copilot-toggle=""
          data-private-copilot-enabled={enabled ? 'true' : 'false'}
          onClick={onToggle}
        >
          {paused ? (
            <Pause className="size-3 shrink-0" aria-hidden />
          ) : (
            <CopilotBotIcon className="size-3 shrink-0" aria-hidden />
          )}
          <span className="hidden sm:inline">{t('privateCopilot.header.short', 'Copilot')}</span>
          {pendingCount > 0 ? (
            <span
              data-private-copilot-badge=""
              className="inline-flex min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] leading-4 font-semibold text-primary-foreground tabular-nums"
            >
              {pendingCount}
            </span>
          ) : null}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={4}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
}
