// Done and Cancel (Dismiss for an ask the host can dismiss) on a Knotport item's card, shown on hover
// or keyboard focus over the card's time, as an item row in a bot's list shows them.
import React from 'react'
import { Check, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { botTakesDismiss } from '@/components/bots/items/bot-item-bulk-writes'
import { useTranslate } from '@/i18n/use-translate'
import { clickPoint } from '@/lib/card-exit-motion/use-card-exit-motion'
import type { TaskBoardCard } from './use-task-board-columns'

export type TaskBoardCardClose = {
  kind: 'done' | 'cancel' | 'dismiss'
  /** The button pressed, inside the card that leaves. */
  from: Element | null
  point: { x: number; y: number } | null
}

/** Whether the card can close from the board, and whether its end action is Dismiss. */
export function taskBoardCardCloses(card: TaskBoardCard): { dismiss: boolean } | null {
  const { source } = card.item
  if (source.provider !== 'knotport' || source.kind !== 'item') {
    return null
  }
  const { status } = source.item
  if (status === 'done' || status === 'canceled') {
    return null
  }
  return { dismiss: status === 'needs_you' && botTakesDismiss(source.bot) }
}

function CloseButton({
  label,
  onPress,
  children
}: {
  label: string
  onPress: (event: React.MouseEvent<HTMLButtonElement>) => void
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost-on-accent"
          size="icon-xs"
          aria-label={label}
          onClick={(event) => {
            // The card opens its details on click; this press only closes it.
            event.stopPropagation()
            onPress(event)
          }}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
}

export function TaskBoardCardCloseActions({
  card,
  className,
  onClose
}: {
  card: TaskBoardCard
  className: string
  onClose: (card: TaskBoardCard, close: TaskBoardCardClose) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const closes = taskBoardCardCloses(card)
  if (!closes) {
    return null
  }
  const endKind = closes.dismiss ? 'dismiss' : 'cancel'
  return (
    <span data-exit-snapshot="skip" className={className}>
      <CloseButton
        label={t('bots.items.row.done', 'Done')}
        onPress={(event) =>
          onClose(card, { kind: 'done', from: event.currentTarget, point: clickPoint(event) })
        }
      >
        <Check className="size-3.5" />
      </CloseButton>
      <CloseButton
        label={
          closes.dismiss
            ? t('bots.items.dismiss.action', 'Dismiss')
            : t('bots.items.row.cancel', 'Cancel')
        }
        onPress={(event) =>
          onClose(card, { kind: endKind, from: event.currentTarget, point: clickPoint(event) })
        }
      >
        <X className="size-3.5" />
      </CloseButton>
    </span>
  )
}
