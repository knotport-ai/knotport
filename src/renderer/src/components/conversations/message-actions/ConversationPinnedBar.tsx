import { useState } from 'react'
import { ChevronDown, Pin, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { formatPlainTextPreview } from '../../../../../shared/text/markdown-preview'

export type PinnedMessagePreview = {
  id: string
  authorName: string
  body: string
}

/** Compact single-line pinned-message bar anchored at the top of a conversation. */
export function ConversationPinnedBar({
  pinnedMessages,
  onJumpToMessage,
  onUnpin
}: {
  pinnedMessages: readonly PinnedMessagePreview[]
  onJumpToMessage: (messageId: string) => void
  onUnpin: (messageId: string) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const [cursor, setCursor] = useState(0)

  if (pinnedMessages.length === 0) {
    return null
  }

  const total = pinnedMessages.length
  const safeIndex = ((cursor % total) + total) % total
  const current = pinnedMessages[safeIndex]!
  const snippet = formatPlainTextPreview(current.body) || current.body.replace(/\s+/g, ' ').trim()

  const handleCycle = (): void => {
    const nextIndex = (safeIndex + 1) % total
    setCursor(nextIndex)
    const target = pinnedMessages[nextIndex]
    if (target) {
      onJumpToMessage(target.id)
    }
  }

  return (
    <div
      data-conversation-pinned-bar=""
      data-pinned-message-id={current.id}
      className="flex h-8 shrink-0 items-center justify-between gap-2 border-b border-border/50 bg-chat-canvas/95 px-3 text-xs"
    >
      <button
        type="button"
        data-pinned-bar-jump=""
        onClick={() => onJumpToMessage(current.id)}
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md py-0.5 text-left outline-none transition-colors hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring"
      >
        <span className="h-3.5 w-0.5 shrink-0 rounded-full bg-theme-accent-ink" aria-hidden />
        <Pin className="size-3 shrink-0 text-theme-accent-ink" aria-hidden />
        <span className="shrink-0 text-[11px] font-medium text-foreground">
          {total > 1
            ? t('conversations.pinnedBar.labelCount', 'Pinned {{index}} of {{total}}', {
                index: safeIndex + 1,
                total
              })
            : t('conversations.pinnedBar.label', 'Pinned message')}
        </span>
        <span className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground">
          {current.authorName ? (
            <>
              <span className="font-medium text-foreground/80">{current.authorName}:</span>{' '}
            </>
          ) : null}
          {snippet}
        </span>
      </button>
      <div className="flex shrink-0 items-center gap-0.5">
        {total > 1 ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost-muted"
                size="icon-xs"
                data-pinned-bar-cycle=""
                aria-label={t('conversations.pinnedBar.next', 'Next pinned message')}
                onClick={handleCycle}
              >
                <ChevronDown className="size-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom" sideOffset={4}>
              {t('conversations.pinnedBar.next', 'Next pinned message')}
            </TooltipContent>
          </Tooltip>
        ) : null}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost-muted"
              size="icon-xs"
              data-pinned-bar-unpin=""
              aria-label={t('conversations.pinnedBar.unpin', 'Unpin message')}
              onClick={() => onUnpin(current.id)}
            >
              <X className="size-3" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={4}>
            {t('conversations.pinnedBar.unpin', 'Unpin message')}
          </TooltipContent>
        </Tooltip>
      </div>
    </div>
  )
}
