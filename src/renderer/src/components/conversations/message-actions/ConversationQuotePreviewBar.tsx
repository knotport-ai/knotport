import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { formatPlainTextPreview } from '../../../../../shared/text/markdown-preview'
import type { MessageQuoteReference } from './message-quote-model'

/** Compact Telegram-style quote preview rendered above the composer while replying/quoting. */
export function ConversationQuotePreviewBar({
  quote,
  onCancel
}: {
  quote: MessageQuoteReference
  onCancel: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const snippet = formatPlainTextPreview(quote.snippet) || quote.snippet
  return (
    <div
      data-conversation-quote-preview=""
      data-quote-message-id={quote.messageId}
      className="mb-1 flex items-center justify-between gap-2 rounded-lg bg-chat-quote-surface px-2.5 py-1.5"
    >
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <span className="h-6 w-[2.5px] shrink-0 rounded-full bg-theme-accent-ink" aria-hidden />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[11px] font-medium leading-tight text-chat-mention-ink">
            {quote.authorName || t('people.chat.replyingTo', 'Replying to')}
          </div>
          <div className="truncate text-[11px] leading-tight text-chat-bubble-muted">{snippet}</div>
        </div>
      </div>
      <Button
        type="button"
        variant="ghost-muted"
        size="icon-xs"
        data-quote-preview-clear=""
        aria-label={t('people.chat.cancelReply', 'Cancel reply')}
        onClick={onCancel}
      >
        <X className="size-3" />
      </Button>
    </div>
  )
}

/** Compact clickable quote header rendered inside a sent message bubble. */
export function MessageQuoteHeader({
  quote,
  onJumpToMessage
}: {
  quote: MessageQuoteReference
  onJumpToMessage?: (messageId: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const snippet = formatPlainTextPreview(quote.snippet) || quote.snippet
  return (
    <button
      type="button"
      data-message-quote-header={quote.messageId}
      onClick={(event) => {
        event.stopPropagation()
        onJumpToMessage?.(quote.messageId)
      }}
      className="mb-1.5 flex w-full max-w-full cursor-pointer items-stretch gap-2 rounded-md bg-chat-quote-surface px-2 py-1 text-left transition-colors outline-none hover:bg-chat-quote-surface-hover focus-visible:ring-1 focus-visible:ring-ring"
    >
      <span className="w-[2.5px] shrink-0 rounded-full bg-theme-accent-ink" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[11px] font-medium leading-tight text-chat-mention-ink">
          {quote.authorName || t('people.chat.replyingTo', 'Replying to')}
        </span>
        <span className="block truncate text-[11px] leading-tight text-chat-bubble-muted">
          {snippet}
        </span>
      </span>
    </button>
  )
}
