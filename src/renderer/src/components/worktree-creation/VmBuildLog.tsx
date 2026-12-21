import React from 'react'
import { useScrollFollow } from '@/lib/list-interaction/use-scroll-follow'

// Recipe stderr explains both slow progress and failures; retain the same fixed log surface.
export function VmBuildLog({
  log,
  emptyLabel
}: {
  log: string
  emptyLabel: string
}): React.JSX.Element {
  const ref = React.useRef<HTMLPreElement>(null)
  useScrollFollow({ scrollRef: ref })
  return (
    <pre
      ref={ref}
      tabIndex={0}
      className="scrollbar-sleek h-72 overflow-auto [overflow-anchor:none] whitespace-pre-wrap rounded-md bg-muted/40 p-3 font-mono text-[11px] leading-4 text-muted-foreground"
    >
      <span className="block">
        {log || <span className="text-muted-foreground/60">{emptyLabel}</span>}
      </span>
    </pre>
  )
}
