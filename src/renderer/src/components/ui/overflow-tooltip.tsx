import * as React from 'react'
import { LazyTooltip } from './lazy-tooltip'
import { isTextCutOff } from './text-overflow'
import { TooltipContent } from './tooltip'

/**
 * Shows the whole text of a label while its own box cuts it off, sideways or below the last line it
 * has room for. A label that fits never opens one, and a closed one mounts nothing in a long list.
 * Neighbours share the app's tooltip provider: the first waits, the next one is there at once.
 */
export function OverflowTooltip({
  content,
  side,
  align,
  sideOffset = 4,
  onEscapeKeyDown,
  children
}: {
  content: React.ReactNode
  side?: React.ComponentProps<typeof TooltipContent>['side']
  align?: React.ComponentProps<typeof TooltipContent>['align']
  sideOffset?: number
  /** While it shows, it is the topmost layer and takes the Escape from the overlay it sits in. */
  onEscapeKeyDown?: React.ComponentProps<typeof TooltipContent>['onEscapeKeyDown']
  /** The element that cuts the text off. */
  children: React.ReactElement
}): React.JSX.Element {
  return (
    <LazyTooltip
      when={isTextCutOff}
      content={
        <TooltipContent
          variant="list-label"
          wrap="normal"
          // It repeats the label right beside it. An arrow held it off by half a row and cut the next
          // row's text in two.
          showArrow={false}
          side={side}
          align={align}
          sideOffset={sideOffset}
          onEscapeKeyDown={onEscapeKeyDown}
        >
          {content}
        </TooltipContent>
      }
    >
      {children}
    </LazyTooltip>
  )
}
