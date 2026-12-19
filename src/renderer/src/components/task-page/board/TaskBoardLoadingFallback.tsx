import React from 'react'
import { cn } from '@/lib/class-names'
import { RAIL_PAGE_GUTTER_X, RailPage } from '@/components/rail-page/RailPage'
import { TASK_BOARD_COLUMN_IDS } from '../../../../../shared/work-items/task-board-status'
import { toggleTaskBoardColumnCollapsed, useTaskBoardPreferences } from './task-board-preferences'
import { TaskBoardColumn } from './TaskBoardColumn'
import type { TaskBoardCard } from './use-task-board-columns'

const BAR = 'rounded bg-foreground/[0.07]'
const noop = (): void => {}
const noCard = (): null => null
const NO_CARDS: TaskBoardCard[] = []

/**
 * What board and quadrant views show while the Tasks page's code loads: the matching page frame
 * and surface skeleton so the real view that replaces it moves nothing and never flashes blank.
 * List view keeps its own first paint.
 */
export function TaskBoardLoadingFallback(): React.JSX.Element | null {
  const { view, collapsed } = useTaskBoardPreferences()
  if (view !== 'board' && view !== 'quadrant') {
    return null
  }
  return (
    <RailPage aria-busy>
      <div
        className={cn(
          'flex h-13 shrink-0 items-center gap-3 border-b border-border',
          RAIL_PAGE_GUTTER_X
        )}
      >
        <span className={cn('h-3 w-12', BAR)} />
        <span className={cn('h-6 w-36 rounded-md', BAR)} />
        <span className={cn('h-6 w-32 rounded-md', BAR)} />
      </div>
      <div
        className={cn(
          'flex h-10.5 shrink-0 items-center gap-4 border-b border-border',
          RAIL_PAGE_GUTTER_X
        )}
      >
        <span className={cn('h-2.5 w-16', BAR)} />
        <span className={cn('h-2.5 w-24', BAR)} />
        <span className={cn('h-2.5 w-14', BAR)} />
      </div>
      {view === 'quadrant' ? (
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <div className="flex h-9 shrink-0 items-center gap-4 border-b border-border/60 px-(--rail-page-gutter)">
            <span className={cn('h-2.5 w-14', BAR)} />
            <span className={cn('h-2.5 w-20', BAR)} />
          </div>
          <div
            className="relative min-h-0 flex-1 bg-background"
            style={{
              backgroundImage:
                'radial-gradient(circle, color-mix(in srgb, var(--foreground) 10%, transparent) 0.75px, transparent 1px)',
              backgroundSize: '18px 18px'
            }}
          >
            <div className="pointer-events-none absolute inset-x-6 top-1/2 h-px bg-muted-foreground/35" />
            <div className="pointer-events-none absolute inset-y-6 left-1/2 w-px bg-muted-foreground/35" />
          </div>
          <div className="flex h-11 shrink-0 items-center gap-4 border-t border-border bg-background px-(--rail-page-gutter)">
            <span className={cn('h-2.5 w-24', BAR)} />
            <span className={cn('h-2.5 w-16', BAR)} />
            <span className={cn('h-2.5 w-16', BAR)} />
            <span className={cn('h-2.5 w-16', BAR)} />
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 min-w-0 flex-1 items-stretch gap-2 overflow-hidden px-(--rail-page-gutter) py-3.5">
          {TASK_BOARD_COLUMN_IDS.map((id) => (
            <TaskBoardColumn
              key={id}
              id={id}
              cards={NO_CARDS}
              collapsed={collapsed.includes(id)}
              startDragActive={false}
              dropTarget={false}
              loading
              hasMore={false}
              loadingMore={false}
              onToggleCollapsed={toggleTaskBoardColumnCollapsed}
              onLoadMore={noop}
              onDragOver={noop}
              onDragLeave={noop}
              onDrop={noop}
              registerVirtualizer={noop}
              renderCard={noCard}
            />
          ))}
        </div>
      )}
    </RailPage>
  )
}
