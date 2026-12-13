import React from 'react'
import { FileDiff } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

export function BotItemDiffChip({
  label,
  tabbable,
  additions,
  deletions,
  changedFileCount,
  onOpenDiff
}: {
  label: string
  tabbable: boolean
  additions: number
  deletions: number
  changedFileCount: number
  onOpenDiff: (split: boolean) => void
}): React.JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          data-bot-item-diff-chip=""
          aria-label={label}
          tabIndex={tabbable ? undefined : -1}
          onClick={(event) => {
            event.stopPropagation()
            onOpenDiff(event.metaKey || event.ctrlKey)
          }}
          className="relative z-10 inline-flex h-5 shrink-0 cursor-pointer items-center gap-1 rounded-sm px-1 text-2xs font-medium tabular-nums text-muted-foreground hover:bg-background/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          {additions + deletions > 0 ? (
            <>
              <span className="text-status-success">+{additions}</span>
              <span className="text-destructive">-{deletions}</span>
            </>
          ) : (
            <>
              <FileDiff className="size-3" />
              <span>{changedFileCount}</span>
            </>
          )}
        </button>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
}
