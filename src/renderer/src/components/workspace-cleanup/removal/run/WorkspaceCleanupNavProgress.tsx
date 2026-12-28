import React from 'react'
import { Loader2 } from 'lucide-react'
import { NumericText } from '@/components/ui/numeric-text'
import { SwapSlot } from '@/components/ui/swap-label'
import { cn } from '@/lib/class-names'
import {
  getWorkspaceCleanupRunCounts,
  getWorkspaceCleanupRunPhase,
  useWorkspaceCleanupRunStore
} from './workspace-cleanup-run-store'

/** Spinner and done/total beside the Settings nav entry while a delete runs. Its place is always kept. */
export function WorkspaceCleanupNavProgress(): React.JSX.Element {
  const run = useWorkspaceCleanupRunStore((s) => s.run)
  const running = run !== null && getWorkspaceCleanupRunPhase(run) === 'running'
  const { deleted, total } = run ? getWorkspaceCleanupRunCounts(run) : { deleted: 0, total: 0 }
  const widest = Math.max(total, 99)
  return (
    // The row turns bold when its page is open; the count keeps one weight, so its place keeps its width.
    <span className="ml-auto flex shrink-0 text-[11px] font-normal text-muted-foreground">
      <SwapSlot present={running} data-workspace-cleanup-progress={running ? 'running' : 'idle'}>
        <span className="flex items-center gap-1">
          <Loader2
            aria-hidden="true"
            className={cn('size-3', running && 'animate-spin motion-reduce:animate-none')}
          />
          <NumericText value={`${deleted}/${total}`} reserve={`${widest}/${widest}`} />
        </span>
      </SwapSlot>
    </span>
  )
}
