import * as React from 'react'
import { handleImeOverlayEscape } from '@/lib/text-input/ime/ime-overlay-escape'
import { LazyTooltip } from './lazy-tooltip'
import { isLabelCutOff, isTextCutOff } from './text-overflow'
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
  label,
  children
}: {
  content: React.ReactNode
  side?: React.ComponentProps<typeof TooltipContent>['side']
  align?: React.ComponentProps<typeof TooltipContent>['align']
  sideOffset?: number
  /** While it shows, it is the topmost layer and takes the Escape from the overlay it sits in. */
  onEscapeKeyDown?: React.ComponentProps<typeof TooltipContent>['onEscapeKeyDown']
  /**
   * The element that cuts the text off, where the pointer and the keyboard only reach a control around
   * or over it. It may be a line of several pieces, and one of them cut short is enough.
   */
  label?: React.RefObject<HTMLElement | null>
  /** What opens it: the element that cuts the text off, or the control for `label`. */
  children: React.ReactElement
}): React.JSX.Element {
  return (
    <LazyTooltip
      when={(trigger) => {
        if (!label) {
          return isTextCutOff(trigger)
        }
        const line = label.current
        return line !== null && isLabelCutOff(line)
      }}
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
          onEscapeKeyDown={(event) => handleImeOverlayEscape(event, onEscapeKeyDown)}
        >
          {content}
        </TooltipContent>
      }
    >
      {children}
    </LazyTooltip>
  )
}
