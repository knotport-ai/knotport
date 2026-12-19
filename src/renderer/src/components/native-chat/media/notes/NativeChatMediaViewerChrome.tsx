import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  MessageSquare,
  Minus,
  Plus,
  X
} from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/class-names'
import { Button } from '@/components/ui/button'
import { ShortcutKeyCombo } from '@/components/ui/ShortcutKeyCombo'
import { useTranslate } from '@/i18n/use-translate'
import {
  clipboardImageCopyErrorDescription,
  imageCopyFailedMessage
} from '@/lib/clipboard/images/clipboard-image-copy'
import type { PanZoomViewport } from '@/components/editor/viewer-viewport/use-pan-zoom-viewport'
import { IMAGE_VIEWER_ZOOM_STEP } from '@/components/editor/viewer-viewport/image-viewer-zoom'
import { imageClipboardPngDataUrl } from '@/components/editor/document-images/image-png-export'
import type { PanZoomSize } from '../../../../../../shared/document-preview/pan-zoom-view'

/** The picture's name in the top-left corner, clear of the macOS window buttons. The rest of the
 *  row lets presses through to the surround, which closes the viewer. */
export function NativeChatMediaViewerTitle({ title }: { title: string }): React.JSX.Element {
  return (
    <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex h-12 items-center pr-4 pl-[calc(1rem+var(--mac-traffic-lights-width,0px))]">
      {/* A hit target, so a press on the name never reaches the surround and closes the viewer. */}
      <div
        className="pointer-events-auto min-w-0 truncate text-xs font-medium text-media-canvas-muted"
        title={title}
      >
        {title}
      </div>
    </div>
  )
}

export type NativeChatMediaViewerStep = {
  previous: (() => void) | null
  next: (() => void) | null
  index: number
  count: number
  /** Why the arrows wait while notes are open. */
  blockedReason: string | null
}

function DockDivider(): React.JSX.Element {
  return <span aria-hidden className="mx-1 h-4 w-px shrink-0 bg-media-dock-divider" />
}

/** The viewer's one control dock, centered at the bottom on frosted glass with no border: step
 *  between images, zoom, Annotate, Copy, Download and Close, in that order. */
export function NativeChatMediaViewerDock({
  title,
  image,
  panZoom,
  annotating,
  canAnnotate,
  panelHidden,
  noteCount,
  step,
  annotateReason,
  annotateHidden,
  placement,
  onAnnotate,
  onShowNotes,
  onClose
}: {
  title: string
  /** The picture shown; null while only its fallback shows. */
  image: { src: string; size: PanZoomSize } | null
  panZoom: PanZoomViewport
  annotating: boolean
  canAnnotate: boolean
  panelHidden: boolean
  noteCount: number
  /** In a message's set of images: back and on (null at that end) and which image this is. */
  step: NativeChatMediaViewerStep | null
  /** Why notes can't be made here. */
  annotateReason: string | null
  /** Annotate is left out entirely (phones view notes only). */
  annotateHidden: boolean
  /** `above-sheet`: the narrow notes sheet covers the bottom. `beside-panel`: the notes panel takes
   *  the right side, so the dock centers on the picture's side and drops zoom when cramped. */
  placement: 'bottom' | 'above-sheet' | 'beside-panel'
  onAnnotate: () => void
  onShowNotes: () => void
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  // With notes, Close is what puts them in the message: its name says so.
  const closeLabel =
    noteCount > 0
      ? t('components.native-chat.notes.closeAndAdd', 'Close and add notes to message')
      : t('components.native-chat.notes.close', 'Close')
  const copy = async (): Promise<void> => {
    if (!image) {
      return
    }
    try {
      await window.api.ui.writeClipboardImage(
        await imageClipboardPngDataUrl(image.src, image.size, null)
      )
      toast.success(t('components.native-chat.notes.copied', 'Copied as PNG'))
    } catch (error) {
      toast.error(imageCopyFailedMessage(), {
        description: clipboardImageCopyErrorDescription(error)
      })
    }
  }
  const previousLabel = t('auto.components.editor.PanZoomImageDialog.previous', 'Previous image')
  const nextLabel = t('auto.components.editor.PanZoomImageDialog.next', 'Next image')
  return (
    <div
      data-native-chat-media-dock=""
      className={cn(
        'absolute z-20 flex h-10 max-w-[calc(100%-1.5rem)] -translate-x-1/2 items-center gap-0.5 rounded-[14px] bg-media-dock px-1 text-media-canvas-foreground shadow-media-dock [-webkit-backdrop-filter:var(--media-dock-filter)] [backdrop-filter:var(--media-dock-filter)]',
        placement === 'above-sheet' ? 'bottom-[calc(54%+0.5rem)]' : 'bottom-3.5',
        placement === 'beside-panel' ? 'left-[calc(50%-10.5rem)]' : 'left-1/2'
      )}
    >
      {step ? (
        <>
          <Button
            type="button"
            // Not `disabled`: a disabled button shows no tooltip, and this one says why.
            aria-disabled={!step.previous}
            onClick={() => step.previous?.()}
            aria-label={previousLabel}
            title={step.blockedReason ?? previousLabel}
            variant="media-dock"
            size="icon-media-dock"
          >
            <ChevronLeft className="size-4" strokeWidth={1.75} />
          </Button>
          <span className="px-1 text-xs whitespace-nowrap text-media-canvas-muted tabular-nums">
            {t('components.native-chat.notes.imageIndex', '{{index}} / {{total}}', {
              index: step.index + 1,
              total: step.count
            })}
          </span>
          <Button
            type="button"
            aria-disabled={!step.next}
            onClick={() => step.next?.()}
            aria-label={nextLabel}
            title={step.blockedReason ?? nextLabel}
            variant="media-dock"
            size="icon-media-dock"
          >
            <ChevronRight className="size-4" strokeWidth={1.75} />
          </Button>
          <DockDivider />
        </>
      ) : null}
      <div
        role="group"
        aria-label={t('components.native-chat.notes.zoom', 'Zoom')}
        className={cn(
          'flex items-center gap-0.5 max-[560px]:hidden',
          placement === 'beside-panel' && 'max-[900px]:hidden'
        )}
      >
        <Button
          type="button"
          variant="media-dock"
          size="icon-media-dock"
          disabled={!panZoom.canZoomOut}
          aria-label={t('components.native-chat.notes.zoomOut', 'Zoom out')}
          onClick={() => panZoom.zoomBy(1 / IMAGE_VIEWER_ZOOM_STEP)}
        >
          <Minus className="size-[15px]" strokeWidth={1.75} />
        </Button>
        <span
          aria-live="polite"
          className="min-w-[38px] text-center text-xs text-media-canvas-muted tabular-nums"
        >
          {/* No picture, no zoom: a dash, never 0%. */}
          {image && panZoom.scale > 0 ? `${Math.round(panZoom.scale * 100)}%` : '–'}
        </span>
        <Button
          type="button"
          variant="media-dock"
          size="icon-media-dock"
          disabled={!panZoom.canZoomIn}
          aria-label={t('components.native-chat.notes.zoomIn', 'Zoom in')}
          onClick={() => panZoom.zoomBy(IMAGE_VIEWER_ZOOM_STEP)}
        >
          <Plus className="size-[15px]" strokeWidth={1.75} />
        </Button>
        <Button
          type="button"
          variant="media-dock"
          size="media-dock"
          disabled={!image || panZoom.isFitted}
          onClick={panZoom.fit}
        >
          {t('components.native-chat.notes.fit', 'Fit')}
        </Button>
        <DockDivider />
      </div>
      {annotateHidden ? null : (
        <>
          <Button
            type="button"
            aria-pressed={annotating}
            aria-disabled={!canAnnotate}
            aria-keyshortcuts={annotating ? 'Escape' : 'C'}
            title={canAnnotate ? undefined : (annotateReason ?? undefined)}
            onClick={() => canAnnotate && onAnnotate()}
            variant={annotating ? 'media-note' : 'media-dock'}
            size="media-dock"
          >
            <MessageSquare aria-hidden className="size-[15px]" strokeWidth={1.75} />
            {annotating
              ? t('components.native-chat.notes.done', 'Done')
              : t('components.native-chat.notes.annotate', 'Annotate')}
            {/* The key as a plain glyph, never a bordered cap; aria-keyshortcuts names it. */}
            <span
              aria-hidden
              className={cn(
                'contents',
                annotating ? 'text-media-note-foreground/70' : 'text-media-dock-faint'
              )}
            >
              <ShortcutKeyCombo size="inline" keys={[annotating ? 'Esc' : 'C']} />
            </span>
          </Button>
          {panelHidden ? (
            <Button
              type="button"
              onClick={onShowNotes}
              aria-label={t('components.native-chat.notes.showNotes', 'Show notes ({{count}})', {
                count: noteCount
              })}
              variant="media-dock"
              size="media-dock"
            >
              {t('components.native-chat.notes.title', 'Notes')}
              <span className="text-xs text-media-canvas-muted tabular-nums">{noteCount}</span>
            </Button>
          ) : null}
          <DockDivider />
        </>
      )}
      <Button
        type="button"
        onClick={() => void copy()}
        aria-disabled={!image}
        aria-label={t('components.native-chat.notes.copy', 'Copy image')}
        title={t('components.native-chat.notes.copy', 'Copy image')}
        variant="media-dock"
        size="icon-media-dock"
      >
        <Copy className="size-[15px]" strokeWidth={1.75} />
      </Button>
      <Button
        asChild
        variant="media-dock"
        size="icon-media-dock"
        aria-disabled={!image}
        className={cn(!image && 'pointer-events-none')}
      >
        <a
          href={image?.src}
          download={title}
          aria-label={t('components.native-chat.notes.download', 'Download')}
          title={t('components.native-chat.notes.download', 'Download')}
        >
          <Download className="size-[15px]" strokeWidth={1.75} />
        </a>
      </Button>
      <DockDivider />
      {/* A 32px target for the one control everyone looks for. */}
      <Button
        type="button"
        data-native-chat-media-close=""
        onClick={onClose}
        aria-label={closeLabel}
        title={closeLabel}
        variant="media-dock"
        size="icon-media-dock-lg"
      >
        <X className="size-4" strokeWidth={1.75} />
      </Button>
    </div>
  )
}
