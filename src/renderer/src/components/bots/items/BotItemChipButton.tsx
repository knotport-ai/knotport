import { useId, type ComponentProps, type ReactNode } from 'react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { SmartTruncate } from '@/components/ui/smart-truncate'
import { cn } from '@/lib/class-names'
import type { SmartEllipsisMode } from '../../../../../shared/text/middle-ellipsis'

/** One link chip: an icon and a short name, cut to fit; the whole name and what a row says is on hover. */
export function BotItemChipButton({
  icon,
  label,
  labelMode,
  suffix,
  tip,
  tooltip = true,
  className,
  ...buttonProps
}: Omit<ComponentProps<'button'>, 'children'> & {
  icon: ReactNode
  label: string
  /** How an address or a file name is shortened; other names are cut at their end. */
  labelMode?: SmartEllipsisMode
  suffix?: string | null
  tip?: string
  /** False when a hover card on the chip already shows what the tooltip would; screen readers still
   *  hear the tip as the chip's description. */
  tooltip?: boolean
}): React.JSX.Element {
  const descriptionId = useId()
  const described = !tooltip && Boolean(tip)
  const chip = (
    <button
      type="button"
      {...buttonProps}
      aria-describedby={described ? descriptionId : buttonProps['aria-describedby']}
      className={cn(
        'flex h-6 min-w-0 max-w-60 items-center gap-1.5 rounded-lg border-0 bg-background/90 px-2 text-xs text-foreground/90 shadow-[0_1px_1px_rgba(15,23,42,0.05)] outline-none transition-colors hover:bg-background focus-visible:ring-2 focus-visible:ring-ring/50 disabled:text-muted-foreground disabled:hover:bg-background/90 dark:bg-muted/60 dark:shadow-[0_1px_2px_rgba(0,0,0,0.28)] dark:hover:bg-muted/85 dark:disabled:hover:bg-muted/60',
        className
      )}
    >
      <span className="flex size-3.5 shrink-0 items-center justify-center">{icon}</span>
      {labelMode ? (
        <SmartTruncate mode={labelMode} text={label} withTooltip={false} />
      ) : (
        <span className="min-w-0 truncate">{label}</span>
      )}
      {suffix ? (
        <span className="shrink-0 text-2xs tabular-nums text-muted-foreground">{suffix}</span>
      ) : null}
    </button>
  )
  if (!tooltip) {
    return described ? (
      <>
        {chip}
        {/* Hidden: read once as the chip's description, never again as loose text. */}
        <span id={descriptionId} hidden>
          {tip}
        </span>
      </>
    ) : (
      chip
    )
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>{chip}</TooltipTrigger>
      <TooltipContent side="bottom" align="start" className="[overflow-wrap:anywhere]">
        {tip ? `${label} · ${tip}` : label}
      </TooltipContent>
    </Tooltip>
  )
}
