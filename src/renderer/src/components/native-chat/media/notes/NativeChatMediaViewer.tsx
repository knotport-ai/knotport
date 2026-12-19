import { useCallback, useEffect, useRef, useState } from 'react'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/lib/class-names'
import { isMacPlatform } from '@/components/native-chat/pane/routing/native-chat-shortcut'
import { useTranslate } from '@/i18n/use-translate'
import { usePanZoomViewport } from '@/components/editor/viewer-viewport/use-pan-zoom-viewport'
import {
  useDecodedImageFrame,
  type ImageFrame
} from '@/components/editor/document-images/use-decoded-image-frame'
import { NativeChatMediaMarks } from './NativeChatMediaMarks'
import { NativeChatMediaNotesPanel } from './NativeChatMediaNotesPanel'
import {
  NativeChatMediaViewerDock,
  NativeChatMediaViewerTitle
} from './NativeChatMediaViewerChrome'
import { useNativeChatNotesEditor } from './use-native-chat-notes-editor'
import {
  nativeChatNoteTimesNeedTenths,
  type NativeChatMediaNote,
  type NativeChatNotesSource
} from './native-chat-media-notes'
import { useNativeChatNotesDelivery } from './use-native-chat-notes-delivery'
import { nativeChatAnnotateReason } from './native-chat-notes-reasons'
import { useNativeChatMediaViewerNarrow } from './use-native-chat-media-viewer-narrow'
import { useNativeChatMediaViewerFocus } from './use-native-chat-media-viewer-focus'
import { useViewerZoomCommands } from '@/components/editor/viewer-viewport/use-viewer-zoom-commands'
import {
  focusNativeChatMediaViewportSoon,
  handleNativeChatMediaViewportKey
} from './native-chat-media-viewport-keys'

export type NativeChatMediaViewerProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Displayable, same-origin source (a blob or data URL), so the marked image can be drawn. */
  src: string | null
  title: string
  source: NativeChatNotesSource
  /** An element inside the chat, used to find its message box. */
  opener: React.RefObject<Element | null>
  /** Notes the viewer opens with, ready to place more. */
  initialNotes?: readonly NativeChatMediaNote[]
  /** Numbering goes on after this: notes already drawn into an image being annotated again. */
  offset?: number
  fallback?: React.ReactNode
  /** False for web images: drawing them would need a cross-origin read, so they are view-only. */
  annotatable?: boolean
  /** Opens ready to place notes (Annotate pressed in the chat's image set). */
  startAnnotating?: boolean
  /** Keeps the viewer open while the chat's own image menu is used over it. */
  onInteractOutside?: React.ComponentProps<typeof DialogContent>['onInteractOutside']
  /** The image the chat's context menu copies. */
  copySrc?: string
  /** In a message's set of images: back and on, by the arrows or ← and →; null at that end. */
  onPrevious?: (() => void) | null
  /** Which of the message's images this is. */
  position?: { index: number; count: number }
  onNext?: (() => void) | null
}

/** What changes together with the picture, in the same commit as it swaps in. */
type ViewerFrameMeta = Pick<
  NativeChatMediaViewerProps,
  'title' | 'position' | 'copySrc' | 'fallback'
> & { annotatable: boolean }

/** Full-window image viewer with notes: Annotate, numbered pins and boxes, and a Notes panel;
 *  Close puts the notes in the message box. One dialog stays mounted while it steps between
 *  images: only the picture, its notes and its zoom change, so a step never fades or flashes. */
export function NativeChatMediaViewer(props: NativeChatMediaViewerProps): React.JSX.Element {
  const { frame, settled } = useDecodedImageFrame<ViewerFrameMeta>({
    key: props.source.path ?? props.source.url ?? props.title,
    src: props.src,
    active: props.open,
    meta: {
      title: props.title,
      position: props.position,
      copySrc: props.copySrc,
      fallback: props.fallback,
      annotatable: props.annotatable ?? true
    }
  })
  // Opens once its first picture is decoded (or its fallback is due), so the viewer never fades
  // in empty or reads 0%.
  const [shown, setShown] = useState(false)
  const nextShown = props.open && (shown || settled)
  if (shown !== nextShown) {
    setShown(nextShown)
  }
  return (
    <Dialog open={shown} onOpenChange={props.onOpenChange}>
      {shown && frame ? <ViewerShell {...props} frame={frame} /> : null}
    </Dialog>
  )
}

function ViewerShell({
  frame,
  onOpenChange,
  opener,
  initialNotes,
  offset = 0,
  startAnnotating = false,
  onInteractOutside,
  onPrevious,
  onNext
}: NativeChatMediaViewerProps & { frame: ImageFrame<ViewerFrameMeta> }): React.JSX.Element {
  const { meta } = frame
  const { title, position, annotatable } = meta
  // Each image starts with its own notes: stepping waits until there are none to lose.
  const editor = useNativeChatNotesEditor({ notes: initialNotes ?? [], offset, scope: frame.key })
  const firstAnnotating = Boolean(initialNotes?.length) || (startAnnotating && annotatable)
  const [wantsAnnotating, setAnnotating] = useState(firstAnnotating)
  const [panelHidden, setPanelHidden] = useState(false)
  // Ringed only when focus arrives by keyboard: an arrow press after a mouse open adds no ring.
  const [keyboardFocus, setKeyboardFocus] = useState(false)
  const [annotatedKey, setAnnotatedKey] = useState(frame.key)
  if (annotatedKey !== frame.key) {
    setAnnotatedKey(frame.key)
    setAnnotating(startAnnotating && annotatable)
    setPanelHidden(false)
  }
  const narrow = useNativeChatMediaViewerNarrow()
  const t = useTranslate()
  const loaded = frame.image && frame.size ? { image: frame.image, size: frame.size } : null
  // Phones view sent notes; making notes needs a pointer and a keyboard, so they get no Annotate.
  const phone = window.matchMedia('(pointer: coarse)').matches
  const annotateReason = nativeChatAnnotateReason(t, annotatable, frame.size ?? undefined)
  const canAnnotate = annotateReason === null && loaded !== null && !phone
  // An image too large to draw on, found once it loads, stays view-only even when opened to annotate.
  const annotating = wantsAnnotating && annotateReason === null
  const { notes } = editor
  const viewportRef = useRef<HTMLDivElement | null>(null)
  // The unzoomed viewport takes focus, so its ring always shows whole, at any zoom.
  const focusMedia = (): void => viewportRef.current?.focus({ preventScroll: true })
  const focusHandlers = useNativeChatMediaViewerFocus(focusMedia)
  const resumeAnnotating = useCallback(() => setAnnotating(true), [])
  const showPanel = useCallback(() => setPanelHidden(false), [])
  const { close } = useNativeChatNotesDelivery({
    opener,
    loaded,
    editor,
    title,
    onOpenChange,
    showPanel,
    onRestored: resumeAnnotating
  })
  const panZoom = usePanZoomViewport({
    content: frame.size,
    contentKey: frame.key,
    contain: true,
    metaWheelZooms: true,
    // A press beside the picture closes the viewer; while annotating it belongs to the notes.
    onClickOutsideContent: annotating ? undefined : () => void close()
  })
  // ⌘+ ⌘− ⌘0 zoom here as in Knotport's other image viewers.
  useViewerZoomCommands(panZoom, 'popup')
  // Set when the close or Clear prompt is answered: it goes on once the answered note is settled.
  const afterPrompt = useRef<'close' | 'clear' | null>(null)
  // A press that started on the bare surround: releasing it there closes, as beside the picture.
  const surroundPress = useRef(false)
  const { setCanvas, canvasHandlers, cursor, scale, offset: viewOffset } = panZoom
  // Stepping away would drop notes in progress, so it waits until there are none.
  const stepping = notes.length === 0 && !editor.pending
  const step =
    position && (onPrevious !== undefined || onNext !== undefined)
      ? {
          previous: stepping ? (onPrevious ?? null) : null,
          next: stepping ? (onNext ?? null) : null,
          ...position,
          blockedReason: stepping
            ? null
            : t(
                'components.native-chat.notes.stepBlocked',
                'Close or clear notes to move between images'
              )
        }
      : null

  useEffect(() => {
    const action = afterPrompt.current
    // While Close holds the notes, an answered Clear waits for them to be released.
    if (action && !editor.hasUnadded && !editor.confirm && !editor.locked) {
      afterPrompt.current = null
      if (action === 'close') {
        void close()
      } else {
        editor.clear()
        viewportRef.current?.focus({ preventScroll: true })
      }
    }
  }, [close, editor])
  const finishAnnotating = (): void => {
    if (editor.hasUnadded) {
      setPanelHidden(false)
      editor.setConfirm({ reason: 'done' })
      return
    }
    editor.closeEditor()
    setAnnotating(false)
  }
  const toggleAnnotating = (): void => {
    if (annotating) {
      finishAnnotating()
    } else {
      setAnnotating(true)
      focusNativeChatMediaViewportSoon(viewportRef.current)
    }
  }
  const place: typeof editor.place = (mark, time) => {
    setPanelHidden(false)
    return editor.place(mark, time)
  }
  const panelOpen = annotating && !panelHidden

  return (
    <DialogContent
      aria-describedby={undefined}
      showCloseButton={false}
      onInteractOutside={(event) => {
        onInteractOutside?.(event)
        if (event.defaultPrevented) {
          return
        }
        // A click outside closes through the same guard as Close: an unadded note asks first, and
        // notes go to the message box or say why they can't, never dropped without a word.
        event.preventDefault()
        void close()
      }}
      data-native-chat-copy-image-src={meta.copySrc}
      surface="media-canvas"
      // Focus starts on the media, not on the first dock button, and returns to the opener.
      {...focusHandlers}
      onPointerDown={(event) => {
        surroundPress.current = event.target === event.currentTarget
      }}
      onClick={(event) => {
        const pressed = surroundPress.current
        surroundPress.current = false
        if (pressed && event.target === event.currentTarget && !annotating) {
          void close()
        }
      }}
      onEscapeKeyDown={(event) => {
        // Esc steps back one layer: the prompt, the note editor, annotating, then the viewer.
        event.preventDefault()
        if (editor.confirm) {
          editor.setConfirm(null)
        } else if (editor.pending || editor.editing) {
          if (editor.hasUnadded) {
            setPanelHidden(false)
            editor.setConfirm({ reason: 'cancel' })
          } else {
            editor.closeEditor()
            focusMedia()
          }
        } else if (annotating) {
          finishAnnotating()
        } else {
          void close()
        }
      }}
      onKeyDown={(event) => {
        const typing =
          event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLInputElement
        if (
          !typing &&
          event.key.toLowerCase() === 'z' &&
          (isMacPlatform() ? event.metaKey : event.ctrlKey)
        ) {
          // ⌘Z / Ctrl+Z undoes any change to the notes; with Shift it redoes, as in Knotport's markup.
          if (event.shiftKey ? editor.redo() : editor.undo()) {
            event.preventDefault()
          }
        } else if (
          !typing &&
          event.key === 'c' &&
          !event.metaKey &&
          !event.ctrlKey &&
          canAnnotate
        ) {
          event.preventDefault()
          toggleAnnotating()
        } else if (!typing && step && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
          const go = event.key === 'ArrowLeft' ? step.previous : step.next
          if (go && !event.altKey && !event.metaKey && !event.ctrlKey) {
            event.preventDefault()
            go()
          }
        } else if (
          !typing &&
          event.key === 'C' &&
          event.shiftKey &&
          !event.metaKey &&
          !event.ctrlKey &&
          !event.altKey &&
          annotating
        ) {
          event.preventDefault()
          setPanelHidden((hidden) => !hidden)
        }
      }}
    >
      <DialogTitle className="sr-only">{title}</DialogTitle>
      <NativeChatMediaViewerTitle title={title} />
      <div
        className={cn(
          'absolute top-12 right-4 bottom-16 left-4',
          panelOpen && !narrow && 'right-[22rem]',
          panelOpen && narrow && 'bottom-[54%]'
        )}
      >
        <div
          ref={(element) => {
            viewportRef.current = element
            setCanvas(element)
          }}
          {...canvasHandlers}
          tabIndex={0}
          role={annotating ? 'application' : undefined}
          aria-label={
            annotating
              ? t(
                  'components.native-chat.notes.mediaLabel',
                  'Media. Click to pin a spot or drag to box an area; Enter pins the center.'
                )
              : title
          }
          onFocus={(event) => setKeyboardFocus(event.currentTarget.matches(':focus-visible'))}
          onBlur={() => setKeyboardFocus(false)}
          onKeyDown={(event) => {
            if (handleNativeChatMediaViewportKey(event, { panZoom, annotating, onPlace: place })) {
              event.preventDefault()
              event.stopPropagation()
            }
          }}
          className={cn(
            'relative size-full touch-none overflow-hidden rounded-sm',
            keyboardFocus
              ? 'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-media-note-ring'
              : 'outline-none',
            !annotating && cursor === 'grab' && 'cursor-grab'
          )}
        >
          {loaded && viewOffset ? (
            // One element for every image: a step swaps its source, already decoded, in place.
            <div
              className="absolute top-0 left-0"
              style={{
                width: loaded.size.width * scale,
                height: loaded.size.height * scale,
                transform: `translate(${viewOffset.x}px, ${viewOffset.y}px)`
              }}
            >
              <img
                src={frame.src ?? undefined}
                alt={title}
                draggable={false}
                className="pointer-events-none size-full select-none rounded-sm shadow-media-image"
              />
              <div className="absolute inset-0">
                <NativeChatMediaMarks
                  notes={notes}
                  pending={editor.pending}
                  selectedId={editor.editing?.id ?? editor.pending?.id ?? null}
                  annotating={annotating}
                  onPlace={(mark) => place(mark)}
                  onOpen={(id) => {
                    if (canAnnotate) {
                      setAnnotating(true)
                    }
                    setPanelHidden(false)
                    editor.open(id)
                  }}
                  onMove={editor.move}
                />
              </div>
            </div>
          ) : null}
          {loaded ? null : (
            <div className="flex size-full items-center justify-center">{meta.fallback}</div>
          )}
        </div>
      </div>
      <NativeChatMediaViewerDock
        title={title}
        image={loaded && frame.src ? { src: frame.src, size: loaded.size } : null}
        panZoom={panZoom}
        annotating={annotating}
        canAnnotate={canAnnotate}
        panelHidden={annotating && panelHidden}
        noteCount={notes.length}
        step={step}
        annotateReason={annotateReason}
        annotateHidden={phone}
        placement={panelOpen ? (narrow ? 'above-sheet' : 'beside-panel') : 'bottom'}
        onAnnotate={toggleAnnotating}
        onShowNotes={() => setPanelHidden(false)}
        onClose={() => void close()}
      />
      {panelOpen ? (
        <div
          className={cn(
            'absolute z-10',
            narrow
              ? 'inset-x-0 bottom-0 flex max-h-[54%] flex-col'
              : 'top-12 right-3 flex max-h-[calc(100%-7rem)]'
          )}
        >
          <NativeChatMediaNotesPanel
            editor={editor}
            preciseTimes={nativeChatNoteTimesNeedTenths(notes)}
            narrow={narrow}
            onHide={() => setPanelHidden(true)}
            onConfirmed={(reason) => {
              if (reason === 'close' || reason === 'clear') {
                // Goes on at the next render, once the answered note is added or gone.
                afterPrompt.current = reason
              } else if (reason === 'done') {
                setAnnotating(false)
              } else {
                focusMedia()
              }
            }}
            onEditorClosed={focusMedia}
          />
        </div>
      ) : null}
    </DialogContent>
  )
}
