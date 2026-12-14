import { useContext, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'
import { basename } from '@/lib/path'
import { AttachmentTextSource } from '../../../../../shared/attachment-text/attachment-text-source'
import type { BotItemCommentImage } from '../../../../../shared/bots/bot-items'
import { isAgentInlineImagePath } from '../../../../../shared/native-chat/input/composer/agent-inline-image-types'
import { NativeChatHtmlPreview } from '../../native-chat/markdown/code/NativeChatHtmlPreview'
import { NativeChatMarkdownImageOwnerContext } from '../../native-chat/media/images/native-chat-markdown-image-owner'
import { observeTranscriptVisibility } from '../../native-chat/media/images/native-chat-image-visibility'
import { createChatAttachmentReader } from '../../native-chat/media/text/native-chat-text-attachment-read'
import { BotItemCommentFiles } from './BotItemCommentFiles'
import { BotItemCommentImages } from './BotItemCommentImages'

// Limit the decoded document before reading its contents, including embedded image data.
const HTML_LIMIT = 2 * 1024 * 1024

function BotItemPage({ path }: { path: string }): React.JSX.Element {
  const t = useTranslate()
  const target = useContext(NativeChatMarkdownImageOwnerContext)?.runtimeContext?.target ?? null
  const ref = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(false)
  const [open, setOpen] = useState(false)
  const [page, setPage] = useState<{ html: string } | 'failed' | 'large' | null>(null)
  const active = near || open
  useEffect(() => (ref.current ? observeTranscriptVisibility(ref.current, setNear) : undefined), [])
  useEffect(() => {
    if (!active) {
      return
    }
    const source = new AttachmentTextSource(path, createChatAttachmentReader(target))
    async function load() {
      await source.chunk(0, 1)
      if (source.size && source.size > HTML_LIMIT) {
        return 'large' as const
      }
      const html = await source.copyText()
      return html.trim() ? { html } : ('failed' as const)
    }
    void load().then(
      (result) => {
        if (!source.disposed) {
          setPage(result)
        }
      },
      () => {
        if (!source.disposed) {
          setPage('failed')
        }
      }
    )
    return () => {
      source.dispose()
      setPage(null)
    }
  }, [active, path, target])
  const name = basename(path)
  const html = page && typeof page === 'object' ? page.html : null
  return (
    <div ref={ref} className="mt-1.5 overflow-hidden rounded-lg border border-border first:mt-0">
      <div className="flex items-center justify-between gap-2 px-2 py-1 text-xs text-muted-foreground">
        <span className="truncate" title={name}>
          {name}
        </span>
        {html ? (
          <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
            {t('bots.needs.open', 'Open')}
          </Button>
        ) : null}
      </div>
      {html ? (
        <>
          <div className="h-20 [&_iframe]:h-full">
            <NativeChatHtmlPreview code={html} />
          </div>
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogContent
              className="w-[95vw] sm:max-w-[95vw] [&_iframe]:h-[80vh]"
              aria-describedby={undefined}
            >
              <DialogTitle className="truncate pr-6">{name}</DialogTitle>
              <NativeChatHtmlPreview code={html} />
            </DialogContent>
          </Dialog>
        </>
      ) : (
        <div className="flex h-20 items-center justify-center px-2 text-xs text-muted-foreground">
          {page === 'large'
            ? t('bots.items.activity.pageLarge', 'This file is too large to preview.')
            : page === 'failed'
              ? t('bots.items.activity.pageFailed', 'Preview unavailable')
              : t('bots.items.activity.pageLoading', 'Loading preview…')}
        </div>
      )}
    </div>
  )
}

export function BotItemAttachments({
  images,
  paths
}: {
  images: readonly BotItemCommentImage[]
  paths: readonly string[]
}): React.JSX.Element {
  const gallery = [...images]
  const pages: string[] = []
  const other: string[] = []
  for (const path of paths) {
    if (isAgentInlineImagePath(path)) {
      if (!gallery.some((image) => image.path === path)) {
        gallery.push({ path, name: basename(path), bytes: 0 })
      }
    } else if (/\.html?$/i.test(path)) {
      pages.push(path)
    } else {
      other.push(path)
    }
  }
  return (
    <>
      <BotItemCommentImages images={gallery} />
      {pages.map((path) => (
        <BotItemPage key={path} path={path} />
      ))}
      <BotItemCommentFiles paths={other} />
    </>
  )
}
