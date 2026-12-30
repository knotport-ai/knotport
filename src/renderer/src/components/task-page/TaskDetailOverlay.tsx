import type { ReactNode } from 'react'
import { X } from 'lucide-react'
import { DismissableLayer } from 'radix-ui/internal'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'

export function TaskDetailOverlay({
  itemKey,
  ownHeader = false,
  summary,
  onClose,
  children
}: {
  itemKey: string
  ownHeader?: boolean
  summary?: ReactNode
  onClose: () => void
  children: ReactNode
}) {
  const t = useTranslate()
  const label = t('taskBoard.detail.label', 'Task details')
  return (
    <DismissableLayer.Root
      role="dialog"
      aria-label={label}
      data-task-detail-overlay=""
      className="pointer-events-auto absolute inset-y-4 right-4 z-40 flex w-[480px] max-w-[calc(100%-2rem)] flex-col overflow-hidden rounded-xl border border-border bg-background shadow-floating motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-right-2 motion-safe:duration-150"
      onDismiss={onClose}
      onEscapeKeyDown={(event) => {
        if (
          event.target instanceof Element &&
          event.target.closest('[data-project-item-title-editor]')
        ) {
          event.preventDefault()
        }
      }}
      onFocusOutside={(event) => event.preventDefault()}
      onPointerDownOutside={(event) => {
        // An item click swaps the content without remounting the panel or interrupting a drag.
        if (
          event.target instanceof Element &&
          event.target.closest(
            '[data-task-node], [data-task-board-card], [data-task-detail-trigger], [data-resource-monitor], [data-recovery-overlay]'
          )
        ) {
          event.preventDefault()
        }
      }}
    >
      {!ownHeader && (
        <header className="relative shrink-0 border-b border-border bg-muted/40 px-4 py-3 pr-12 text-settings-detail">
          {summary ?? <span className="font-semibold">{label}</span>}
          <Button
            variant="ghost-muted"
            size="icon-sm"
            className="absolute right-2 top-2"
            aria-label={t('common.close', 'Close')}
            onClick={onClose}
          >
            <X className="size-4" />
          </Button>
        </header>
      )}
      <div
        key={itemKey}
        className="flex min-h-0 flex-1 flex-col overflow-y-auto scroll-stable scrollbar-sleek motion-safe:animate-in motion-safe:fade-in motion-safe:duration-150"
      >
        {children}
      </div>
    </DismissableLayer.Root>
  )
}
