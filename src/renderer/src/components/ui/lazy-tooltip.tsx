import * as React from 'react'
import * as Slot from 'radix-ui/slot'
import { Tooltip, TooltipTrigger } from './tooltip'

// Only focus the arming dropped: a later remount must not pull focus from where the user moved it.
function focusOnMount(node: HTMLElement | null): void {
  if (node && (document.activeElement === null || document.activeElement === document.body)) {
    node.focus()
  }
}

/**
 * A tooltip whose Radix parts mount on the trigger's first hover or focus: a long list of rows, each
 * holding a closed tooltip, mounted more for the tooltips than for the rows. Arming mounts the trigger
 * again, so one armed by focus takes the focus back.
 */
export function LazyTooltip({
  delayDuration,
  content,
  children
}: {
  delayDuration?: number
  /** A `TooltipContent`. */
  content: React.ReactNode
  children: React.ReactElement
}): React.JSX.Element {
  const [armedBy, setArmedBy] = React.useState<'pointer' | 'focus' | null>(null)
  if (armedBy === null) {
    return (
      <Slot.Root onPointerEnter={() => setArmedBy('pointer')} onFocus={() => setArmedBy('focus')}>
        {children}
      </Slot.Root>
    )
  }
  return (
    <Tooltip delayDuration={delayDuration}>
      <TooltipTrigger asChild ref={armedBy === 'focus' ? focusOnMount : undefined}>
        {children}
      </TooltipTrigger>
      {content}
    </Tooltip>
  )
}
