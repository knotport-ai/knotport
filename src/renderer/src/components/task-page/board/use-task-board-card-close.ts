// Closing a Knotport item from the Tasks page: its card leaves at once with the owner's exit motion,
// the write goes to its bot's host, and a failed write brings the card back with the host's error.
import { useCallback, useMemo } from 'react'
import { toast } from 'sonner'
import { botErrorMessage } from '@/components/bots/bot-presentation'
import { dismissBotItems, setBotItemsStatus } from '@/components/bots/items/bot-item-bulk-writes'
import { botItemExitKey, botItemExitSignature } from '@/components/bots/items/bot-item-exits'
import { useExitingCards, type ExitingCardTest } from '@/lib/card-exit-motion/card-exit-removals'
import { useCardExitMotion, useCardExitPlayer } from '@/lib/card-exit-motion/use-card-exit-motion'
import { TASK_BOARD_COLUMN_IDS } from '../../../../../shared/work-items/task-board-status'
import type { TaskBoardCardClose } from './TaskBoardCardCloseActions'
import type { TaskBoardCard, TaskBoardColumns } from './use-task-board-columns'

function cardElement(card: TaskBoardCard): Element | null {
  return document.querySelector(`[data-task-board-card="${CSS.escape(card.item.key)}"]`)
}

/** A Knotport item shares its key with its Home row, so closing it in one place drops it in both. */
function exitKey(card: TaskBoardCard): string {
  const { source } = card.item
  return source.provider === 'knotport' && source.kind === 'item'
    ? botItemExitKey(source.item)
    : card.item.key
}

function exitSignature(card: TaskBoardCard): string {
  const { source } = card.item
  return source.provider === 'knotport' && source.kind === 'item'
    ? botItemExitSignature(source.item)
    : (card.item.providerStateType ?? card.item.state)
}

/** The columns without the cards closed a moment ago, until their host's read moves them. */
export function withoutExitingCards(
  columns: TaskBoardColumns,
  exiting: ExitingCardTest
): TaskBoardColumns {
  let changed = false
  const next = { ...columns }
  for (const id of TASK_BOARD_COLUMN_IDS) {
    const cards = columns[id]
    const kept = cards.filter((card) => !exiting(exitKey(card), exitSignature(card)))
    if (kept.length !== cards.length) {
      next[id] = kept
      changed = true
    }
  }
  return changed ? next : columns
}

export function useVisibleTaskBoardColumns(columns: TaskBoardColumns): TaskBoardColumns {
  const exiting = useExitingCards()
  return useMemo(() => withoutExitingCards(columns, exiting), [columns, exiting])
}

export function useTaskBoardCardClose(
  onClosed: (card: TaskBoardCard) => void
): (card: TaskBoardCard, close: TaskBoardCardClose) => void {
  const leave = useCardExitMotion()
  return useCallback(
    (card, close) => {
      const { source } = card.item
      if (source.provider !== 'knotport' || source.kind !== 'item') {
        return
      }
      const { bot, item } = source
      const restore = leave({
        from: close.from ?? cardElement(card),
        action: close.kind,
        point: close.point,
        key: botItemExitKey(item),
        signature: botItemExitSignature(item)
      })
      onClosed(card)
      const write =
        close.kind === 'dismiss'
          ? dismissBotItems(
              bot,
              [item.uid],
              item.question ? { [item.uid]: item.question.eventId } : {}
            )
          : setBotItemsStatus(bot, [item.uid], close.kind === 'done' ? 'done' : 'canceled')
      write.catch((error: unknown) => {
        restore()
        toast.error(botErrorMessage(error))
      })
    },
    [leave, onClosed]
  )
}

/** Hide from board: the card peels away as the board's hidden list drops it. */
export function useTaskBoardHideExit(): (card: TaskBoardCard) => void {
  const play = useCardExitPlayer()
  return useCallback(
    (card) => play({ from: cardElement(card), action: 'hide', point: null, key: card.item.key }),
    [play]
  )
}
