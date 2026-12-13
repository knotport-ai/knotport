import React from 'react'
import {
  ChevronDown,
  Circle,
  CircleCheck,
  CircleDotDashed,
  GitPullRequest,
  MessageCircleQuestion
} from 'lucide-react'
import { cn } from '@/lib/class-names'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { StatusBadge } from '@/components/ui/status-badge'
import type { TaskBoardColumnId } from '../../../../../shared/work-items/task-board-status'

// Light pieces the board and its Suspense fallback both draw, so the headers and skeletons never move.
/** While a source is still loading, empty columns hold this many skeleton cards; others get one more. */
export const SKELETONS_WHEN_EMPTY: Record<TaskBoardColumnId, number> = {
  todo: 3,
  'in-progress': 2,
  'needs-you': 1,
  'in-review': 2,
  done: 2
}
export type SkeletonShape = { ref: string; lines: [string, string | null] }
export const SKELETON_SHAPES: readonly SkeletonShape[] = [
  { ref: 'w-24', lines: ['w-[90%]', 'w-[62%]'] },
  { ref: 'w-20', lines: ['w-[82%]', null] },
  { ref: 'w-28', lines: ['w-[94%]', 'w-[48%]'] }
]
const BAR = 'rounded bg-foreground/[0.07]'

/** A card's outline in the real card's proportions: head row, title lines and meta row. */
export function TaskBoardSkeletonCard({ shape }: { shape: SkeletonShape }): React.JSX.Element {
  return (
    <div className="flex flex-col gap-1.5 rounded-[10px] bg-card px-2.5 pt-2 pb-2.5 motion-safe:animate-pulse">
      <div className="flex h-4.5 items-center gap-1.5">
        <span className={cn('size-3', BAR)} />
        <span className={cn('h-2', shape.ref, BAR)} />
        <span className="flex-1" />
        <span className={cn('size-4.5 rounded-[3px] bg-foreground/[0.07]')} />
      </div>
      <div className="flex flex-col gap-1.5 py-0.5">
        <span className={cn('h-2.5', shape.lines[0], BAR)} />
        {shape.lines[1] ? <span className={cn('h-2.5', shape.lines[1], BAR)} /> : null}
      </div>
      <div className="flex min-h-4 items-center gap-2.5">
        <span className={cn('h-2 w-12', BAR)} />
        <span className="h-3.5 w-10 rounded-full bg-foreground/[0.07]" />
      </div>
    </div>
  )
}

/** The column's count, or a small gray placeholder until every source has answered. */
export function TaskBoardColumnCount({
  count,
  pending
}: {
  count: number
  pending: boolean
}): React.JSX.Element {
  return pending ? (
    <span aria-hidden className="h-3.5 w-5 shrink-0 rounded-full bg-foreground/[0.08]" />
  ) : (
    <StatusBadge variant="tag" className="tabular-nums">
      {count}
    </StatusBadge>
  )
}

export function taskBoardColumnLabel(id: TaskBoardColumnId, t: Translate): string {
  switch (id) {
    case 'todo':
      return t('taskBoard.column.todo', 'Todo')
    case 'in-progress':
      return t('taskBoard.column.inProgress', 'In progress')
    case 'needs-you':
      return t('taskBoard.column.needsYou', 'Needs you')
    case 'in-review':
      return t('taskBoard.column.inReview', 'In review')
    case 'done':
      return t('taskBoard.column.done', 'Done')
  }
}

export function TaskBoardColumnIcon({ id }: { id: TaskBoardColumnId }): React.JSX.Element {
  const className = 'size-3.5 shrink-0'
  switch (id) {
    case 'todo':
      return <Circle className={cn(className, 'text-muted-foreground')} aria-hidden />
    case 'in-progress':
      return (
        <CircleDotDashed className={cn(className, 'text-workspace-status-progress')} aria-hidden />
      )
    case 'needs-you':
      return <MessageCircleQuestion className={cn(className, 'text-agent-question')} aria-hidden />
    case 'in-review':
      return (
        <GitPullRequest className={cn(className, 'text-workspace-status-review')} aria-hidden />
      )
    case 'done':
      return <CircleCheck className={cn(className, 'text-workspace-status-done')} aria-hidden />
  }
}

/** A column's heading: fold arrow, icon, name and count (gray until every read that feeds it settles). */
export function TaskBoardColumnHeading({
  id,
  count,
  pending
}: {
  id: TaskBoardColumnId
  count: number
  pending: boolean
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <>
      <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      <TaskBoardColumnIcon id={id} />
      <span className="truncate text-settings-heading font-semibold">
        {taskBoardColumnLabel(id, t)}
      </span>
      <TaskBoardColumnCount count={count} pending={pending} />
      {id === 'done' ? (
        <span className="truncate text-2xs text-muted-foreground">
          {t('taskBoard.column.doneWindow', 'last 7 days')}
        </span>
      ) : null}
    </>
  )
}
