import * as React from 'react'

import { cn } from '@/lib/class-names'
import { LazyTooltip } from './lazy-tooltip'
import { TooltipContent } from './tooltip'

/**
 * People as overlapping avatars: the first few, then a "+N". Every name stays reachable: screen
 * readers read the whole list, and a focusable stack shows it in a tooltip on hover or focus.
 * Inside a trigger that already names everyone (a menu button, a row), leave it unfocusable.
 */
function AvatarStack({
  avatars,
  names,
  limit = 3,
  focusable = false,
  className
}: {
  /** One keyed avatar per person, in display order. */
  avatars: readonly React.ReactElement[]
  /** The same people's names, in the same order. */
  names: readonly string[]
  limit?: number
  focusable?: boolean
  className?: string
}) {
  if (avatars.length === 0) {
    return null
  }
  const hidden = avatars.length - Math.min(avatars.length, limit)
  const content = (
    <>
      <span aria-hidden className="flex min-w-0 -space-x-1 overflow-hidden">
        {avatars.slice(0, limit)}
      </span>
      {hidden > 0 ? (
        <span
          aria-hidden
          className="ms-1 shrink-0 text-3xs font-medium text-muted-foreground tabular-nums"
        >
          +{hidden}
        </span>
      ) : null}
      <span className="sr-only">{names.join(', ')}</span>
    </>
  )
  const frame = cn('inline-flex max-w-full min-w-0 items-center', className)
  if (!focusable) {
    return (
      <span data-slot="avatar-stack" className={frame}>
        {content}
      </span>
    )
  }
  return (
    <LazyTooltip content={<TooltipContent wrap="normal">{names.join(', ')}</TooltipContent>}>
      <button
        type="button"
        data-slot="avatar-stack"
        className={cn(
          frame,
          'cursor-default rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring/50'
        )}
      >
        {content}
      </button>
    </LazyTooltip>
  )
}

export { AvatarStack }
