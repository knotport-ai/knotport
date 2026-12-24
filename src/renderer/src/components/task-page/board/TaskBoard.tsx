import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Virtualizer } from '@tanstack/react-virtual'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import {
  TASK_BOARD_COLUMN_IDS,
  taskBoardDropVerdict,
  type TaskBoardColumnId
} from '../../../../../shared/work-items/task-board-status'
import type {
  TaskBoardCard as TaskBoardCardModel,
  TaskBoardColumns
} from './use-task-board-columns'
import { TaskBoardColumn } from './TaskBoardColumn'
import { TaskBoardCard } from './TaskBoardCard'
import { TaskBoardCardMenu, type TaskBoardCardActions } from './TaskBoardCardMenu'
import { toggleTaskBoardColumnCollapsed } from './task-board-preferences'

const DRAG_MIME = 'application/x-knotport-task-board-card'
// A release this soon after the last dragover landed on that column.
const RELEASE_WINDOW_MS = 150

type DragState = { key: string; column: TaskBoardColumnId }

export type TaskBoardProps = {
  columns: TaskBoardColumns
  collapsed: readonly TaskBoardColumnId[]
  selectedKey: string | null
  /** Columns some source has nothing for yet; they hold skeleton cards and a gray count. */
  loadingColumns: ReadonlySet<TaskBoardColumnId>
  hasMore: boolean
  loadingMore: boolean
  onLoadMore: () => void
  onSelect: (card: TaskBoardCardModel) => void
  actions: TaskBoardCardActions
}

function nextFocusKey(
  columns: TaskBoardColumns,
  visible: readonly TaskBoardColumnId[],
  current: string,
  key: string
): { key: string; column: TaskBoardColumnId; index: number } | null {
  const colIndex = visible.findIndex((id) => columns[id].some((card) => card.item.key === current))
  if (colIndex === -1) {
    return null
  }
  const column = visible[colIndex]
  const index = columns[column].findIndex((card) => card.item.key === current)
  if (key === 'ArrowUp' || key === 'ArrowDown') {
    const next = index + (key === 'ArrowUp' ? -1 : 1)
    const card = columns[column][next]
    return card ? { key: card.item.key, column, index: next } : null
  }
  const step = key === 'ArrowLeft' ? -1 : 1
  for (let i = colIndex + step; i >= 0 && i < visible.length; i += step) {
    const target = columns[visible[i]]
    if (target.length > 0) {
      const nextIndex = Math.min(index, target.length - 1)
      return { key: target[nextIndex].item.key, column: visible[i], index: nextIndex }
    }
  }
  return null
}

export function TaskBoard({
  columns,
  collapsed,
  selectedKey,
  loadingColumns,
  hasMore,
  loadingMore,
  onLoadMore,
  onSelect,
  actions
}: TaskBoardProps): React.JSX.Element {
  const t = useTranslate()
  const boardRef = useRef<HTMLDivElement>(null)
  const virtualizers = useRef(new Map<TaskBoardColumnId, Virtualizer<HTMLDivElement, Element>>())
  const [drag, setDrag] = useState<DragState | null>(null)
  const [dropTarget, setDropTarget] = useState<TaskBoardColumnId | null>(null)
  const lastOverRef = useRef<{ column: TaskBoardColumnId; at: number } | null>(null)
  const droppedRef = useRef(false)
  const [focusKey, setFocusKey] = useState<string | null>(null)
  const [pendingFocus, setPendingFocus] = useState<string | null>(null)
  const [contextKey, setContextKey] = useState<string | null>(null)
  const collapsedSet = useMemo(() => new Set(collapsed), [collapsed])
  const visible = useMemo(
    () => TASK_BOARD_COLUMN_IDS.filter((id) => !collapsedSet.has(id)),
    [collapsedSet]
  )
  const cardByKey = useMemo(() => {
    const map = new Map<string, TaskBoardCardModel>()
    for (const id of TASK_BOARD_COLUMN_IDS) {
      for (const card of columns[id]) {
        map.set(card.item.key, card)
      }
    }
    return map
  }, [columns])
  // The roving tab stop falls back to the first visible card when the focused one leaves the board.
  const focusedColumn = focusKey ? cardByKey.get(focusKey)?.column : undefined
  const tabStopKey =
    focusedColumn && visible.includes(focusedColumn)
      ? focusKey
      : (visible.map((id) => columns[id][0]).find(Boolean)?.item.key ?? null)

  const registerVirtualizer = useCallback(
    (id: TaskBoardColumnId, virtualizer: Virtualizer<HTMLDivElement, Element> | null) => {
      if (virtualizer) {
        virtualizers.current.set(id, virtualizer)
      } else {
        virtualizers.current.delete(id)
      }
    },
    []
  )

  useEffect(() => {
    if (!pendingFocus) {
      return
    }
    const frame = requestAnimationFrame(() => {
      const node = boardRef.current?.querySelector<HTMLElement>(
        `[data-task-board-card="${CSS.escape(pendingFocus)}"]`
      )
      node?.focus()
      setPendingFocus(null)
    })
    return () => cancelAnimationFrame(frame)
  }, [pendingFocus])

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement
    const key = target.dataset.taskBoardCard
    if (!key) {
      return
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      const card = cardByKey.get(key)
      if (card) {
        onSelect(card)
      }
      return
    }
    if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) {
      return
    }
    event.preventDefault()
    const next = nextFocusKey(columns, visible, key, event.key)
    if (!next) {
      return
    }
    virtualizers.current.get(next.column)?.scrollToIndex(next.index, { align: 'auto' })
    setFocusKey(next.key)
    setPendingFocus(next.key)
  }

  const handleDragStart = useCallback(
    (card: TaskBoardCardModel, event: React.DragEvent<HTMLDivElement>) => {
      event.dataTransfer.setData(DRAG_MIME, card.item.key)
      event.dataTransfer.effectAllowed = 'move'
      droppedRef.current = false
      lastOverRef.current = null
      setDrag({ key: card.item.key, column: card.column })
    },
    []
  )
  const handleDragEnd = useCallback(() => {
    const over = lastOverRef.current
    if (
      drag &&
      !droppedRef.current &&
      over &&
      over.column !== drag.column &&
      Date.now() - over.at <= RELEASE_WINDOW_MS &&
      taskBoardDropVerdict(drag.column, over.column).kind === 'refuse'
    ) {
      toast(
        t(
          'taskBoard.drop.refused',
          "Columns follow each task's state. Drag a Todo card into In progress to start it."
        )
      )
    }
    setDrag(null)
    setDropTarget(null)
  }, [drag, t])
  const handleDragOver = useCallback(
    (column: TaskBoardColumnId, event: React.DragEvent<HTMLElement>) => {
      if (!drag) {
        return
      }
      lastOverRef.current = { column, at: Date.now() }
      if (taskBoardDropVerdict(drag.column, column).kind !== 'start') {
        // Why no preventDefault: the browser refuses the drop and snaps the card back.
        return
      }
      event.preventDefault()
      event.dataTransfer.dropEffect = 'move'
      setDropTarget(column)
    },
    [drag]
  )
  const handleDragLeave = useCallback((column: TaskBoardColumnId) => {
    setDropTarget((current) => (current === column ? null : current))
  }, [])
  const handleDrop = useCallback(
    (column: TaskBoardColumnId, event: React.DragEvent<HTMLElement>) => {
      event.preventDefault()
      const key = event.dataTransfer.getData(DRAG_MIME)
      const card = cardByKey.get(key)
      droppedRef.current = true
      setDropTarget(null)
      if (card && taskBoardDropVerdict(card.column, column).kind === 'start') {
        actions.start(card)
      }
    },
    [actions, cardByKey]
  )

  const renderCard = useCallback(
    (card: TaskBoardCardModel) => (
      <TaskBoardCardMenu
        card={card}
        actions={actions}
        onOpenChange={(open) => setContextKey(open ? card.item.key : null)}
      >
        <TaskBoardCard
          card={card}
          selected={card.item.key === selectedKey}
          focused={card.item.key === tabStopKey}
          contextOpen={card.item.key === contextKey}
          dragging={drag?.key === card.item.key}
          onOpen={onSelect}
          onFocusCard={(focused) => setFocusKey(focused.item.key)}
          onCardDragStart={handleDragStart}
          onCardDragEnd={handleDragEnd}
          onClose={actions.close}
        />
      </TaskBoardCardMenu>
    ),
    [actions, selectedKey, tabStopKey, contextKey, drag, onSelect, handleDragStart, handleDragEnd]
  )

  return (
    <div
      ref={boardRef}
      role="group"
      aria-label={t('taskBoard.label', 'Tasks board')}
      // Swiping pans the columns and drags cards; it never leaves the board.
      data-knotport-history-swipe-ignore=""
      // Cards that close here play their exit over the whole board.
      data-exit-motion-scope=""
      data-exit-motion-clip=""
      onKeyDown={handleKeyDown}
      className="flex min-h-0 min-w-0 flex-1 items-stretch gap-2 overflow-x-auto overflow-y-hidden px-(--rail-page-gutter) py-3.5 scrollbar-sleek"
    >
      {TASK_BOARD_COLUMN_IDS.map((id) => (
        <TaskBoardColumn
          key={id}
          id={id}
          cards={columns[id]}
          collapsed={collapsedSet.has(id)}
          startDragActive={drag?.column === 'todo'}
          dropTarget={dropTarget === id}
          loading={loadingColumns.has(id)}
          hasMore={hasMore}
          loadingMore={loadingMore && id !== 'done'}
          onToggleCollapsed={toggleTaskBoardColumnCollapsed}
          onLoadMore={onLoadMore}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          registerVirtualizer={registerVirtualizer}
          renderCard={renderCard}
        />
      ))}
    </div>
  )
}
