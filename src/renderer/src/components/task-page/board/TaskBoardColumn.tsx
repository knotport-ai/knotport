import React, { useEffect, useRef } from 'react'
import { useVirtualizer, type Virtualizer } from '@tanstack/react-virtual'
import { ChevronRight, LoaderCircle, Play } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import type { TaskBoardColumnId } from '../../../../../shared/work-items/task-board-status'
import type { TaskBoardCard } from './use-task-board-columns'
import {
  SKELETONS_WHEN_EMPTY,
  SKELETON_SHAPES,
  TaskBoardColumnCount,
  TaskBoardColumnHeading,
  TaskBoardColumnIcon,
  TaskBoardSkeletonCard,
  taskBoardColumnLabel
} from './TaskBoardColumnParts'

const CARD_ESTIMATE_PX = 92
const CARD_GAP_PX = 6
const LOAD_MORE_THRESHOLD_PX = 240

function emptyCopy(id: TaskBoardColumnId, t: Translate): { title: string; hint: string | null } {
  switch (id) {
    case 'todo':
      return { title: t('taskBoard.empty.todo', 'No open tasks'), hint: null }
    case 'in-progress':
      return {
        title: t('taskBoard.empty.inProgress', 'Nothing in progress'),
        hint: t('taskBoard.empty.inProgressHint', 'Drag a Todo card here to start it')
      }
    case 'needs-you':
      return { title: t('taskBoard.empty.needsYou', 'Nothing needs you'), hint: null }
    case 'in-review':
      return { title: t('taskBoard.empty.inReview', 'No open pull requests'), hint: null }
    case 'done':
      return { title: t('taskBoard.empty.done', 'Nothing finished in the last 7 days'), hint: null }
  }
}

export type TaskBoardColumnProps = {
  id: TaskBoardColumnId
  cards: readonly TaskBoardCard[]
  collapsed: boolean
  /** A Todo card is being dragged: In progress shows its drop slot. */
  startDragActive: boolean
  dropTarget: boolean
  /** First load with nothing cached: empty columns hold skeleton cards so the layout does not jump. */
  loading: boolean
  hasMore: boolean
  loadingMore: boolean
  onToggleCollapsed: (id: TaskBoardColumnId) => void
  onLoadMore: () => void
  onDragOver: (id: TaskBoardColumnId, event: React.DragEvent<HTMLElement>) => void
  onDragLeave: (id: TaskBoardColumnId) => void
  onDrop: (id: TaskBoardColumnId, event: React.DragEvent<HTMLElement>) => void
  registerVirtualizer: (
    id: TaskBoardColumnId,
    virtualizer: Virtualizer<HTMLDivElement, Element> | null
  ) => void
  renderCard: (card: TaskBoardCard, index: number) => React.ReactNode
}

export function TaskBoardColumn(props: TaskBoardColumnProps): React.JSX.Element {
  const t = useTranslate()
  const { id, cards, collapsed, onToggleCollapsed } = props
  const label = taskBoardColumnLabel(id, t)
  if (collapsed) {
    return (
      <section
        aria-label={label}
        className="flex h-full w-9 shrink-0 flex-col items-center rounded-[10px] bg-settings-surface-subtle pt-1.5"
        onDragOver={(event) => props.onDragOver(id, event)}
        onDrop={(event) => props.onDrop(id, event)}
      >
        <button
          type="button"
          aria-expanded={false}
          onClick={() => onToggleCollapsed(id)}
          className="flex flex-col items-center gap-2 rounded-md px-1 py-1 text-foreground outline-none hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden />
          <TaskBoardColumnIcon id={id} />
          <TaskBoardColumnCount count={cards.length} pending={props.loading} />
          <span className="text-settings-heading font-semibold [writing-mode:vertical-rl]">
            {label}
          </span>
          {id === 'done' ? (
            <span className="text-2xs text-muted-foreground [writing-mode:vertical-rl]">
              {t('taskBoard.column.doneWindow', 'last 7 days')}
            </span>
          ) : null}
        </button>
      </section>
    )
  }
  return <ExpandedTaskBoardColumn {...props} label={label} />
}

function ExpandedTaskBoardColumn({
  id,
  cards,
  label,
  startDragActive,
  dropTarget,
  loading,
  hasMore,
  loadingMore,
  onToggleCollapsed,
  onLoadMore,
  onDragOver,
  onDragLeave,
  onDrop,
  registerVirtualizer,
  renderCard
}: TaskBoardColumnProps & { label: string }): React.JSX.Element {
  const t = useTranslate()
  const scrollRef = useRef<HTMLDivElement>(null)
  const virtualizer = useVirtualizer({
    count: cards.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => CARD_ESTIMATE_PX,
    getItemKey: (index) => cards[index]?.item.key ?? index,
    gap: CARD_GAP_PX,
    overscan: 6
  })
  useEffect(() => {
    registerVirtualizer(id, virtualizer)
    return () => registerVirtualizer(id, null)
  }, [id, virtualizer, registerVirtualizer])
  const showDropSlot = id === 'in-progress' && startDragActive
  const empty = emptyCopy(id, t)
  return (
    <section
      aria-label={label}
      data-task-board-column={id}
      data-exit-motion-list=""
      className={cn(
        'flex h-full w-[266px] shrink-0 flex-col rounded-[10px] bg-settings-surface-subtle transition-[box-shadow,background-color]',
        dropTarget && 'bg-foreground/[0.07]'
      )}
      onDragOver={(event) => onDragOver(id, event)}
      onDragLeave={() => onDragLeave(id)}
      onDrop={(event) => onDrop(id, event)}
    >
      <div className="flex h-9 shrink-0 items-center px-1.5">
        <button
          type="button"
          aria-expanded
          onClick={() => onToggleCollapsed(id)}
          className="flex min-w-0 items-center gap-1.5 rounded-md px-1 py-1 outline-none hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          <TaskBoardColumnHeading id={id} count={cards.length} pending={loading} />
        </button>
      </div>
      {showDropSlot ? (
        <div className="mx-1.5 mb-1.5 flex h-[76px] shrink-0 flex-col items-center justify-center gap-1 rounded-[10px] bg-foreground/[0.06] px-3 text-center text-2xs text-muted-foreground">
          <Play className="size-3.5" aria-hidden />
          <span className="font-medium text-foreground">
            {t('taskBoard.drop.title', 'Drop to start a workspace')}
          </span>
          <span>{t('taskBoard.drop.hint', 'Same as Start in the list')}</span>
        </div>
      ) : null}
      <div
        ref={scrollRef}
        className="min-h-0 flex-1 overflow-y-auto scroll-stable overflow-x-hidden px-1.5 pb-2 scrollbar-sleek"
        onScroll={(event) => {
          const el = event.currentTarget
          if (
            hasMore &&
            !loadingMore &&
            el.scrollHeight > el.clientHeight &&
            el.scrollTop + el.clientHeight >= el.scrollHeight - LOAD_MORE_THRESHOLD_PX
          ) {
            onLoadMore()
          }
        }}
      >
        {cards.length === 0 && loading ? null : cards.length === 0 ? (
          <div className="mt-0.5 flex h-20 flex-col items-center justify-center gap-0.5 rounded-[10px] bg-foreground/[0.025] px-4 text-center text-2xs text-muted-foreground">
            <span className="font-medium">{empty.title}</span>
            {empty.hint ? <span>{empty.hint}</span> : null}
          </div>
        ) : (
          <div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
            {virtualizer.getVirtualItems().map((row) => {
              const card = cards[row.index]
              return card ? (
                <div
                  key={row.key}
                  ref={virtualizer.measureElement}
                  data-index={row.index}
                  className="absolute left-0 top-0 w-full"
                  style={{ transform: `translateY(${row.start}px)` }}
                >
                  {renderCard(card, row.index)}
                </div>
              ) : null
            })}
          </div>
        )}
        {loading ? (
          <div
            className={cn('flex flex-col gap-1.5', cards.length > 0 && 'mt-1.5')}
            aria-hidden
            data-task-board-skeletons=""
          >
            {SKELETON_SHAPES.slice(0, cards.length > 0 ? 1 : SKELETONS_WHEN_EMPTY[id]).map(
              (shape, index) => (
                <TaskBoardSkeletonCard key={index} shape={shape} />
              )
            )}
          </div>
        ) : null}
        {loadingMore ? (
          <div className="flex h-8 items-center justify-center text-muted-foreground">
            <LoaderCircle className="size-3.5 animate-spin" aria-hidden />
          </div>
        ) : null}
      </div>
    </section>
  )
}
