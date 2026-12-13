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
 * What board view shows while the Tasks page's code loads: the page frame and the board's own columns, with
 * their real headings, gray counts and skeleton cards, so the board that replaces it moves nothing.
 * List view keeps its own first paint.
 */
export function TaskBoardLoadingFallback(): React.JSX.Element | null {
  const { view, collapsed } = useTaskBoardPreferences()
  if (view !== 'board') {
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
    </RailPage>
  )
}
