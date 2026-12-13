import { Check, Copy, Forward, Trash2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'

/** Subtle circular checkbox rendered beside each message row during multi-select mode. */
export function MessageSelectCheckbox({
  selected,
  className
}: {
  selected: boolean
  className?: string
}): React.JSX.Element {
  return (
    <span
      aria-hidden
      data-message-select-checkbox={selected ? 'checked' : 'unchecked'}
      className={cn(
        'mt-1.5 inline-flex size-4 shrink-0 items-center justify-center rounded-full border transition-colors',
        selected
          ? 'border-primary bg-primary text-primary-foreground'
          : 'border-muted-foreground/45 bg-transparent text-transparent',
        className
      )}
    >
      <Check className="size-2.5 stroke-[2.5]" />
    </span>
  )
}

/** Sleek compact bottom action bar replacing the composer during multi-select mode. */
export function ConversationSelectionBar({
  selectedCount,
  onCopy,
  onForward,
  onDelete,
  onCancel
}: {
  selectedCount: number
  onCopy: () => void
  onForward: () => void
  onDelete: () => void
  onCancel: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const disabled = selectedCount === 0
  return (
    <div data-conversation-selection-bar="" className="px-4 py-2.5">
      <div className="mx-auto flex w-full max-w-(--chat-content-max-width) items-center justify-between gap-2 rounded-xl border border-border/70 bg-chat-composer-surface px-3 py-2 shadow-xs">
        <div className="flex min-w-0 items-center gap-2">
          <Button
            type="button"
            variant="ghost-muted"
            size="icon-xs"
            data-selection-cancel=""
            aria-label={t('common.cancel', 'Cancel')}
            onClick={onCancel}
          >
            <X className="size-3.5" />
          </Button>
          <span
            data-selection-count={String(selectedCount)}
            className="text-xs font-medium tabular-nums text-foreground"
          >
            {t('conversations.selectionBar.count', '{{count}} selected', {
              count: selectedCount
            })}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={disabled}
            data-selection-copy=""
            onClick={onCopy}
          >
            <Copy className="size-3.5" />
            {t('conversations.messageMenu.copy', 'Copy')}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={disabled}
            data-selection-forward=""
            onClick={onForward}
          >
            <Forward className="size-3.5" />
            {t('conversations.messageMenu.forward', 'Forward')}
          </Button>
          <Button
            type="button"
            variant="ghost-destructive"
            size="xs"
            disabled={disabled}
            data-selection-delete=""
            onClick={onDelete}
          >
            <Trash2 className="size-3.5" />
            {t('conversations.messageMenu.delete', 'Delete')}
          </Button>
          <Button
            type="button"
            variant="ghost-muted"
            size="xs"
            data-selection-cancel-button=""
            onClick={onCancel}
          >
            {t('common.cancel', 'Cancel')}
          </Button>
        </div>
      </div>
    </div>
  )
}
