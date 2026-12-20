import { Check, Copy, CornerUpRight, Ellipsis, Forward, Trash2, X } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'

export function MessageSelectCheckbox({
  selected,
  className
}: {
  selected: boolean
  className?: string
}) {
  return (
    <span
      aria-hidden
      data-message-select-checkbox={selected ? 'checked' : 'unchecked'}
      className={cn(
        'mt-1.5 inline-flex size-[17px] shrink-0 items-center justify-center rounded-full',
        selected
          ? 'bg-foreground text-background'
          : 'border border-muted-foreground/50 text-transparent',
        className
      )}
    >
      <Check className="size-2.5 stroke-[2.5]" />
    </span>
  )
}

export function ConversationSelectionBar({
  selectedCount,
  onCopy,
  onForward,
  onDelete,
  onCancel,
  onClear,
  onHandoff,
  shareable = true,
  gutterClassName = 'px-4',
  surfaceClassName
}: {
  selectedCount: number
  onCopy: () => void
  onForward: () => void
  onDelete?: () => void
  onCancel: () => void
  onClear: () => void
  onHandoff: () => void
  shareable?: boolean
  gutterClassName?: string
  surfaceClassName?: string
}) {
  const t = useTranslate()
  const disabled = selectedCount === 0
  return (
    <div
      data-conversation-selection-bar=""
      className={cn(
        gutterClassName,
        'shrink-0 pt-3 pb-6 motion-safe:animate-in motion-safe:fade-in'
      )}
    >
      <div className={cn('message-selection', surfaceClassName)}>
        <strong
          aria-live="polite"
          data-selection-count={selectedCount}
          className="text-sm font-semibold tabular-nums"
        >
          {t('conversations.selectionBar.count', '{{count}} selected', { count: selectedCount })}
        </strong>
        <button
          type="button"
          className="text-muted-foreground"
          disabled={disabled}
          onClick={onClear}
        >
          {t('batch.clear', 'Clear')}
        </button>
        <div className="flex-1" />
        <button type="button" disabled={disabled} data-selection-copy="" onClick={onCopy}>
          <Copy />
          {t('conversations.messageMenu.copy', 'Copy')}
        </button>
        <button
          type="button"
          disabled={disabled || !shareable}
          className="batch-secondary"
          data-selection-forward=""
          onClick={onForward}
        >
          <Forward />
          {t('conversations.messageMenu.forward', 'Forward')}
        </button>
        <button
          type="button"
          disabled={disabled || !shareable}
          className="batch-primary"
          data-selection-handoff=""
          onClick={onHandoff}
        >
          <CornerUpRight />
          {t('batch.handoff', 'Hand off to Agent')}
        </button>
        {onDelete && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                disabled={disabled}
                aria-label={t('batch.more', 'More actions')}
              >
                <Ellipsis />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuItem data-selection-delete="" variant="destructive" onSelect={onDelete}>
                <Trash2 />
                {t('conversations.messageMenu.delete', 'Delete')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        <button
          type="button"
          data-selection-cancel=""
          className="text-muted-foreground"
          onClick={onCancel}
          aria-label={t('common.cancel', 'Cancel')}
        >
          <X />
          {t('batch.esc', 'Esc')}
        </button>
      </div>
    </div>
  )
}
