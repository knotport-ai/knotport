import { useId, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { toast } from 'sonner'
import { MessageSquare } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ShortcutKeyCombo } from '@/components/ui/ShortcutKeyCombo'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { PanZoomImageDialog } from '@/components/editor/document-images/PanZoomImageDialog'
import {
  acquireLocalImageSrcLease,
  loadLocalImageSrc,
  useLocalImageSrcResult
} from '@/components/editor/document-images/useLocalImageSrc'
import {
  useAdjacentImagePreload,
  type ImagePreload
} from '@/components/editor/document-images/use-decoded-image-frame'
import { useTranslate } from '@/i18n/use-translate'
import type { NativeChatFileLinkContext } from '../../../links/actions/native-chat-file-link-context'
import { copyableNativeChatImageSrc, keepPreviewOpenForChatMenu } from '../native-chat-image-copy'
import { NativeChatImageActionsMenu } from '../NativeChatImageActionsMenu'
import type { NativeChatGalleryEntry } from './native-chat-image-gallery-capture'
import type { NativeChatGalleryCloseReason } from './NativeChatImageGallery'

type StepDirection = 'previous' | 'next'

/** Moves focus a step or load took away: to an arrow after a step, otherwise the dialog itself. */
function recoverFocus(content: HTMLElement, direction: StepDirection | null): void {
  const active = document.activeElement
  const lost =
    !active ||
    active === document.body ||
    !active.isConnected ||
    (active instanceof HTMLButtonElement && active.disabled)
  if (!lost) {
    return
  }
  const arrow = (which: StepDirection): HTMLElement | null =>
    content.querySelector<HTMLElement>(`[data-image-step="${which}"]:not(:disabled)`)
  const target = direction
    ? (arrow(direction) ?? arrow(direction === 'next' ? 'previous' : 'next'))
    : null
  ;(target ?? content).focus({ preventScroll: true })
}

/** Reads and decodes a gallery image ahead of a step to it, through the cache its tile reads. */
function galleryImagePreload(entry: NativeChatGalleryEntry | undefined): ImagePreload | null {
  if (!entry) {
    return null
  }
  const { source } = entry.image
  if (source.kind === 'url') {
    return { key: entry.key, resolve: () => source.url }
  }
  const { rawSrc, filePath, connectionId, runtimeContext, access } = source
  return {
    key: entry.key,
    resolve: () => loadLocalImageSrc(rawSrc, filePath, connectionId, runtimeContext, access),
    lease: () => acquireLocalImageSrcLease(rawSrc, filePath, connectionId, runtimeContext, access)
  }
}

export function NativeChatImageGalleryDialog({
  open,
  entry,
  previousEntry,
  nextEntry,
  position,
  count,
  announcement,
  fileLinkContext,
  canStep,
  onStep,
  onClose,
  onCloseAutoFocus
}: {
  open: boolean
  entry: NativeChatGalleryEntry
  /** The images a step would show, read and decoded ahead so the step swaps in at once. */
  previousEntry?: NativeChatGalleryEntry
  nextEntry?: NativeChatGalleryEntry
  /** Among images whose messages are still loaded. */
  position: number
  count: number
  /** Said once per step; a count that later shrinks is not announced again. */
  announcement: string
  fileLinkContext: NativeChatFileLinkContext | null
  canStep: Record<StepDirection, boolean>
  onStep: (direction: StepDirection) => void
  onClose: (reason: NativeChatGalleryCloseReason) => void
  onCloseAutoFocus: (event: Event) => void
}): React.JSX.Element {
  const t = useTranslate()
  const descriptionId = useId()
  const [menuOpen, setMenuOpen] = useState(false)
  const handingOff = useRef(false)
  const stepDirection = useRef<StepDirection | null>(null)
  const menuWasOpen = useRef(false)
  const { image } = entry
  const local = image.source.kind === 'local' ? image.source : null
  const read = useLocalImageSrcResult(
    local?.rawSrc,
    local?.filePath ?? '',
    local?.connectionId,
    local?.runtimeContext,
    local?.access
  )
  const readable =
    image.source.kind === 'url' ? image.source.url : read.status === 'ready' ? read.src : undefined
  // The payload that would not decode, not the image: a reread brings a new URL and another try.
  const [undecodable, setUndecodable] = useState<string | null>(null)
  const decoded = !readable || readable !== undecodable
  const src = decoded ? readable : undefined
  const failed = !decoded || (!readable && read.status === 'failed')
  // Copy offers the picture on screen: none before the first one shows or once one fails. While a
  // step loads, the previous picture is still what shows.
  const [onScreen, setOnScreen] = useState<string | null>(null)
  const copySrc = onScreen ? copyableNativeChatImageSrc(onScreen) : undefined

  // The shown image and its neighbors stay pinned and decoded; new pins come before old ones go,
  // since releasing can prune and revoke the image being stepped to.
  useAdjacentImagePreload(
    open
      ? [
          galleryImagePreload(entry),
          galleryImagePreload(previousEntry),
          galleryImagePreload(nextEntry)
        ]
      : []
  )

  useLayoutEffect(() => {
    const direction = stepDirection.current
    stepDirection.current = null
    const menuClosed = menuWasOpen.current && !menuOpen
    menuWasOpen.current = menuOpen
    // A closing menu restores its own trigger's focus on this commit.
    const content = document.querySelector('[data-native-chat-image-gallery]')
    if (!menuClosed && content instanceof HTMLElement) {
      recoverFocus(content, direction)
    }
  })

  const step = (direction: StepDirection): void => {
    setMenuOpen(false)
    stepDirection.current = direction
    onStep(direction)
  }
  const help = t(
    'components.native-chat.imageGallery.scopeHelp',
    "Images near this part of the chat when you opened the preview. Images further up or down aren't included. Close and reopen to update."
  )
  const chip = (text: string, status: boolean): React.ReactNode => (
    <span
      role={status ? 'status' : undefined}
      aria-busy={status ? undefined : true}
      className="rounded-md border border-border bg-background px-2 py-1 text-sm text-foreground"
    >
      {text}
    </span>
  )

  const loading = chip(t('components.native-chat.imageGallery.loading', 'Loading image…'), false)
  // Notes need a pointer and a keyboard, so phones view images only, as in the message's own viewer.
  const annotate =
    entry.annotate && !window.matchMedia('(pointer: coarse)').matches ? entry.annotate : null
  const startAnnotating = (): void => {
    if (!annotate) {
      return
    }
    // The image's row takes it first; only then does this viewer close, so the image is never left
    // with no viewer at all.
    if (!annotate()) {
      toast(
        t(
          'components.native-chat.imageGallery.annotateUnavailable',
          'This image is no longer on screen. Close the preview and open it again to annotate.'
        )
      )
      return
    }
    // The message's own viewer takes over: this one closes without handing focus back first.
    handingOff.current = true
    flushSync(() => {
      setMenuOpen(false)
      onClose('handoff')
    })
  }
  const annotateLabel = t('components.native-chat.notes.annotate', 'Annotate')

  return (
    <PanZoomImageDialog
      gallery
      data-native-chat-image-gallery=""
      aria-describedby={descriptionId}
      open={open}
      onOpenChange={(next) => !next && onClose('user')}
      src={src}
      imageKey={entry.key}
      failed={failed}
      onImageError={() => setUndecodable(readable ?? null)}
      onShownImageChange={setOnScreen}
      title={image.title}
      showTitle
      fallback={
        failed
          ? chip(
              image.label
                ? t('components.native-chat.imageGallery.loadFailed', "Couldn't load {{name}}", {
                    name: image.label
                  })
                : t('components.native-chat.composer.imageUnavailable', 'Preview unavailable'),
              true
            )
          : loading
      }
      // Either chip shows only once a step has waited past its grace time; until then the previous
      // image stays, so a quick local read never flashes one.
      loadingFallback={src && /^https?:/i.test(src) ? loading : undefined}
      data-native-chat-copy-image-src={copySrc}
      onInteractOutside={keepPreviewOpenForChatMenu}
      onPrevious={canStep.previous ? () => step('previous') : null}
      onNext={canStep.next ? () => step('next') : null}
      onKeyDown={(event) => {
        if (
          annotate &&
          event.key === 'c' &&
          !event.metaKey &&
          !event.ctrlKey &&
          !event.altKey &&
          !(event.target instanceof Element && event.target.closest('[role=menu],[role=listbox]'))
        ) {
          event.preventDefault()
          startAnnotating()
          return
        }
        // Arrows inside the actions menu move through it, never through the images.
        if (
          (event.key === 'ArrowLeft' || event.key === 'ArrowRight') &&
          (menuOpen ||
            (event.target instanceof Element && event.target.closest('[role=menu],[role=listbox]')))
        ) {
          event.preventDefault()
        }
      }}
      onCloseAutoFocus={(event) => {
        if (handingOff.current) {
          event.preventDefault()
        }
        onCloseAutoFocus(event)
      }}
      stepStatus={
        <span
          aria-hidden
          title={help}
          className="px-1.5 text-xs whitespace-nowrap text-muted-foreground tabular-nums"
        >
          {position}
          <span className="max-[420px]:hidden"> </span>/
          <span className="max-[420px]:hidden"> </span>
          {count}
        </span>
      }
      liveContent={
        <>
          <p id={descriptionId} className="sr-only">
            {t(
              'components.native-chat.imageGallery.description',
              'Images in this view: {{position}} of {{count}}. {{help}}',
              {
                position,
                count,
                help
              }
            )}
          </p>
          <p className="sr-only" aria-live="polite" aria-atomic="true">
            {announcement}
          </p>
        </>
      }
      toolbarActions={
        <>
          {annotate ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={annotateLabel}
                  aria-keyshortcuts="C"
                  onClick={startAnnotating}
                >
                  <MessageSquare />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom" sideOffset={4}>
                <span className="flex items-center gap-2">
                  {annotateLabel}
                  <ShortcutKeyCombo size="compact" keys={['C']} />
                </span>
              </TooltipContent>
            </Tooltip>
          ) : null}
          {image.actions ? (
            <NativeChatImageActionsMenu
              href={image.actions.href}
              isFile={image.actions.isFile}
              fileLinkContext={fileLinkContext}
              open={menuOpen}
              onOpenChange={setMenuOpen}
              restoresFocus={() => !handingOff.current && open}
              onRun={(action) => {
                handingOff.current = true
                flushSync(() => {
                  setMenuOpen(false)
                  onClose('handoff')
                })
                void action.run()
              }}
            />
          ) : null}
        </>
      }
    />
  )
}
