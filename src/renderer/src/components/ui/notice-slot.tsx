import * as React from 'react'
import { cn } from '@/lib/class-names'
import { Collapse } from './collapse'

/**
 * Where a banner or an inline notice appears. It slides open and shut instead of jumping, and holds its
 * last content while it closes, so a caller can drop the message and `open` together. With `reserve` the
 * content's space is kept while closed too, for a notice that comes and goes often; keep passing it.
 */
export function NoticeSlot({
  open,
  reserve = false,
  className,
  children
}: {
  open: boolean
  reserve?: boolean
  className?: string
  children: React.ReactNode
}): React.JSX.Element {
  const [lastShown, setLastShown] = React.useState(children)
  if (open && lastShown !== children) {
    setLastShown(children)
  }
  const content = open ? children : lastShown
  if (reserve) {
    return (
      <div
        data-slot="notice-slot"
        aria-hidden={open ? undefined : true}
        inert={!open}
        className={cn(className, !open && 'invisible')}
      >
        {content}
      </div>
    )
  }
  return (
    <Collapse open={open} keepMounted className={className}>
      {content}
    </Collapse>
  )
}
