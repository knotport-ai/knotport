// Message-level multi-image attachment gallery with crisp click-to-preview lightbox.
import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  copyableNativeChatImageSrc,
  keepPreviewOpenForChatMenu
} from '@/components/native-chat/media/images/native-chat-image-copy'
import { resolveSingleImageDisplaySize } from '@/lib/list-interaction/chat-transcript-window'
import type { ChatImageAttachment } from '../../../../../shared/conversations/chat-attachments'

export function ChatMessageAttachments({
  attachments,
  align = 'left'
}: {
  attachments: readonly ChatImageAttachment[]
  align?: 'left' | 'right'
}): React.JSX.Element | null {
  const t = useTranslate()
  const [previewIndex, setPreviewIndex] = useState<number | null>(null)
  const previewImage = previewIndex !== null ? (attachments[previewIndex] ?? null) : null
  const multiple = attachments.length > 1

  useEffect(() => {
    if (previewIndex === null || !multiple) {
      return
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'ArrowLeft') {
        event.preventDefault()
        setPreviewIndex((idx) =>
          idx === null ? null : (idx - 1 + attachments.length) % attachments.length
        )
      } else if (event.key === 'ArrowRight') {
        event.preventDefault()
        setPreviewIndex((idx) => (idx === null ? null : (idx + 1) % attachments.length))
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [attachments.length, multiple, previewIndex])

  if (attachments.length === 0) {
    return null
  }

  return (
    <>
      <div
        data-chat-message-attachments=""
        className={cn(
          'grid gap-1.5',
          attachments.length === 1
            ? 'grid-cols-1'
            : attachments.length === 2
              ? 'grid-cols-2 max-w-[360px]'
              : 'grid-cols-3 max-w-[420px]',
          align === 'right' ? 'ml-auto' : ''
        )}
      >
        {attachments.map((image, index) => {
          const singleSize =
            attachments.length === 1
              ? resolveSingleImageDisplaySize(image.width, image.height)
              : null
          return (
            <button
              key={image.id}
              type="button"
              data-chat-message-image={image.id}
              data-native-chat-copy-image-src={copyableNativeChatImageSrc(image.dataUrl)}
              aria-label={t('people.chat.previewImage', 'Preview image {{name}}', {
                name: image.name
              })}
              onClick={() => setPreviewIndex(index)}
              style={
                singleSize
                  ? {
                      width: `${singleSize.width}px`,
                      height: `${singleSize.height}px`,
                      aspectRatio: `${singleSize.width} / ${singleSize.height}`
                    }
                  : undefined
              }
              className={cn(
                'group/img relative overflow-hidden rounded-xl bg-surface-inner text-left transition-opacity hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                attachments.length === 1 ? 'max-h-[260px] max-w-[320px]' : 'aspect-square'
              )}
            >
              <img
                src={image.dataUrl}
                alt={image.name}
                width={singleSize?.width ?? image.width}
                height={singleSize?.height ?? image.height}
                loading="lazy"
                decoding="async"
                className={cn(
                  'block cursor-zoom-in object-cover',
                  attachments.length === 1
                    ? singleSize
                      ? 'size-full'
                      : 'max-h-[260px] max-w-[320px] w-auto'
                    : 'size-full'
                )}
              />
            </button>
          )
        })}
      </div>

      <Dialog open={previewImage !== null} onOpenChange={(open) => !open && setPreviewIndex(null)}>
        <DialogContent
          scrollable
          showCloseButton={false}
          className="max-w-[90vw] sm:max-w-[820px]"
          data-native-chat-copy-image-src={copyableNativeChatImageSrc(previewImage?.dataUrl)}
          onInteractOutside={keepPreviewOpenForChatMenu}
        >
          <DialogTitle className="sr-only">
            {previewImage?.name ?? t('people.chat.imagePreview', 'Image preview')}
          </DialogTitle>
          {previewImage ? (
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2 px-1">
                <span className="truncate text-xs font-medium text-foreground">
                  {previewImage.name}
                  {multiple && previewIndex !== null
                    ? ` (${previewIndex + 1}/${attachments.length})`
                    : ''}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label={t('common.close', 'Close')}
                  onClick={() => setPreviewIndex(null)}
                >
                  <X className="size-3.5" />
                </Button>
              </div>
              <div className="relative flex max-h-[75vh] items-center justify-center overflow-hidden rounded-lg bg-muted/30">
                {multiple ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="icon-round"
                    aria-label={t('people.chat.previousImage', 'Previous image')}
                    onClick={() =>
                      setPreviewIndex((idx) =>
                        idx === null ? null : (idx - 1 + attachments.length) % attachments.length
                      )
                    }
                    className="absolute left-2 z-10"
                  >
                    <ChevronLeft className="size-4" />
                  </Button>
                ) : null}
                <img
                  src={previewImage.dataUrl}
                  alt={previewImage.name}
                  className="max-h-[75vh] max-w-full object-contain"
                />
                {multiple ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="icon-round"
                    aria-label={t('people.chat.nextImage', 'Next image')}
                    onClick={() =>
                      setPreviewIndex((idx) =>
                        idx === null ? null : (idx + 1) % attachments.length
                      )
                    }
                    className="absolute right-2 z-10"
                  >
                    <ChevronRight className="size-4" />
                  </Button>
                ) : null}
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  )
}
