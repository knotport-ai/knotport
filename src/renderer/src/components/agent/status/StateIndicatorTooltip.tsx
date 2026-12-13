import type { ComponentProps, ReactElement } from 'react'
import { TooltipContent } from '@/components/ui/tooltip'
import { LazyTooltip } from '@/components/ui/lazy-tooltip'

export const STATE_INDICATOR_TOOLTIP_DELAY_MS = 600
export type StateIndicatorTooltipSide = ComponentProps<typeof TooltipContent>['side']

export function StateIndicatorTooltip({
  label,
  side = 'top',
  children
}: {
  label: string | null
  side?: StateIndicatorTooltipSide
  children: ReactElement
}): React.JSX.Element {
  if (label === null) {
    return children
  }

  // Every status glyph in a list holds one, so it mounts on the glyph's first hover.
  return (
    <LazyTooltip
      delayDuration={STATE_INDICATOR_TOOLTIP_DELAY_MS}
      content={
        <TooltipContent side={side} sideOffset={6}>
          {label}
        </TooltipContent>
      }
    >
      {children}
    </LazyTooltip>
  )
}
