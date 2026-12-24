// One task in the Tasks page's List view: its column, title and Knotport head. A Knotport item's row
// shows Done and Cancel on hover over its time, as its card on the Board does. Closed, the row only
// slides aside as it fades: it spans the page, where a peel or a fire would be too much.
import React from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { TaskBoardColumnId } from '../../../../../shared/work-items/task-board-status'
import { TaskBoardColumnIcon, taskBoardColumnLabel } from './TaskBoardColumnParts'
import { KnotportCardHead } from './TaskBoardKnotportParts'
import {
  TaskBoardCardCloseActions,
  taskBoardCardCloses,
  type TaskBoardCardClose
} from './TaskBoardCardCloseActions'
import type { TaskBoardCard } from './use-task-board-columns'

const ROW_CLOSE_ACTIONS =
  'pointer-events-none absolute right-(--rail-page-gutter) top-1/2 flex -translate-y-1/2 items-center gap-0.5 opacity-0 group-hover/card:pointer-events-auto group-hover/card:opacity-100 group-has-[:focus-visible]/card:pointer-events-auto group-has-[:focus-visible]/card:opacity-100'

export function TaskBoardListRow({
  id,
  card,
  selected,
  onOpen,
  onClose
}: {
  id: TaskBoardColumnId
  card: TaskBoardCard
  selected: boolean
  onOpen: (card: TaskBoardCard) => void
  onClose: (card: TaskBoardCard, close: TaskBoardCardClose) => void
}): React.JSX.Element {
  const t = useTranslate()
  const closable = taskBoardCardCloses(card) !== null
  return (
    <div
      data-exit-motion-item="card"
      data-exit-motion-shape="wide-row"
      data-task-board-card={card.item.key}
      className="group/card relative"
    >
      <button
        type="button"
        data-task-detail-trigger=""
        aria-pressed={selected}
        onClick={() => onOpen(card)}
        className={cn(
          'flex w-full items-center gap-4 border-b border-border/60 px-(--rail-page-gutter) py-3 text-left text-sm hover:bg-muted/50 aria-pressed:bg-muted',
          'group-hover/card:bg-muted/50'
        )}
      >
        <span className="flex w-32 items-center gap-2 text-xs text-muted-foreground">
          <TaskBoardColumnIcon id={id} />
          {taskBoardColumnLabel(id, t)}
        </span>
        <span className="min-w-0 flex-1 truncate">{card.item.title}</span>
        <KnotportCardHead card={card} actionsOnHover={closable} />
      </button>
      {closable ? (
        <TaskBoardCardCloseActions card={card} className={ROW_CLOSE_ACTIONS} onClose={onClose} />
      ) : null}
    </div>
  )
}
