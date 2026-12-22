// Compact thumbnail strip for staged image attachments inside People DM, Private Mode, and Group chat composers.
import { X } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import type { ChatImageAttachment } from '../../../../../shared/conversations/chat-attachments'

export function ChatImageAttachmentStrip({
  attachments,
  onRemove,
  notice
}: {
  attachments: readonly ChatImageAttachment[]
  onRemove: (id: string) => void
  notice?: string | null
}): React.JSX.Element | null {
  const t = useTranslate()
  if (attachments.length === 0 && !notice) {
    return null
  }
  return (
    <div className="mb-1.5 flex flex-col gap-1">
      {attachments.length > 0 ? (
        // Two whole rows of thumbnails, then it scrolls.
        <div
          data-chat-composer-attachments=""
          className="scrollbar-sleek scrollbar-sleek-persistent flex max-h-[126px] flex-wrap items-center gap-1.5 overflow-y-auto pt-1.5 pr-1.5 pb-0.5 pl-1"
        >
          {attachments.map((image, index) => (
            <div
              key={image.id}
              data-chat-composer-attachment={image.id}
              title={image.name}
              className="group/thumb relative size-14 shrink-0 rounded-lg bg-surface-inner"
            >
              <img
                src={image.dataUrl}
                alt={
                  image.name ||
                  t('people.chat.imageNumber', 'Image {{number}}', { number: index + 1 })
                }
                className="size-full rounded-[7px] object-cover"
              />
              <button
                type="button"
                data-remove-image-attachment={image.id}
                aria-label={t('people.chat.removeImage', 'Remove image {{name}}', {
                  name: image.name || `${index + 1}`
                })}
                onClick={() => onRemove(image.id)}
                className="absolute -top-1.5 -right-1.5 flex size-4.5 items-center justify-center rounded-full bg-surface-raised shadow-surface-raised text-badge-neutral transition-colors hover:bg-destructive hover:text-destructive-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X className="size-3" />
              </button>
            </div>
          ))}
        </div>
      ) : null}
      {notice ? (
        <p
          role="status"
          data-chat-attachment-notice=""
          className="px-1.5 text-2xs text-muted-foreground"
        >
          {notice}
        </p>
      ) : null}
    </div>
  )
}
