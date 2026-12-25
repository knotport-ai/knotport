import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { KP_UI_SIZES } from '../../../../../shared/kp-ui/document/kp-ui-catalog'
import type { KpUiElementNode } from '../../../../../shared/kp-ui/document/kp-ui-document'
import { readKpUiRepeats } from '../../../../../shared/kp-ui/document/kp-ui-each'
import {
  kpUiBoundCell,
  readKpUiChoice,
  readKpUiText
} from '../../../../../shared/kp-ui/document/kp-ui-props'
import {
  isKpUiLiteral,
  isKpUiRecord,
  type KpUiLiteral
} from '../../../../../shared/kp-ui/expression/kp-ui-expression'
import { useKpUiBlockScope } from './kp-ui-block-context'
import { KpUiRepeatScope } from './KpUiLogic'

const WIDTHS = { sm: 'w-[min(11.5rem,72%)]', md: 'w-[min(14.5rem,80%)]', lg: 'w-[min(19rem,88%)]' }
const FADE = '1.5rem'

type Slide = { readonly key: string; readonly value: KpUiLiteral; readonly content: ReactNode }

/** Which ends of the track have more cards beyond them. */
type Edges = { readonly before: boolean; readonly after: boolean }

function edgesOf(track: HTMLElement): Edges {
  const end = track.scrollWidth - track.clientWidth
  return { before: track.scrollLeft > 2, after: track.scrollLeft < end - 2 }
}

function maskOf({ before, after }: Edges): string | undefined {
  if (!before && !after) {
    return undefined
  }
  const start = before ? `transparent 0, #000 ${FADE}` : '#000 0'
  const finish = after ? `#000 calc(100% - ${FADE}), transparent 100%` : '#000 100%'
  return `linear-gradient(to right, ${start}, ${finish})`
}

function prefersLessMotion(): boolean {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
}

/**
 * Cards in a row that scrolls and snaps. With `of`, one card per item; with `bind`, a card is picked
 * by pressing it or the arrows, and a card picked anywhere else scrolls into view.
 */
export function KpUiCarousel({
  node,
  slides: written,
  children
}: {
  node: KpUiElementNode
  /** The cards written out one by one, when there is no `of`. */
  slides: readonly ReactNode[]
  children: ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const { scope, words, set, decision } = useKpUiBlockScope()
  const track = useRef<HTMLDivElement>(null)
  const [edges, setEdges] = useState<Edges>({ before: false, after: false })
  const cell = kpUiBoundCell(node)
  const name = typeof node.p?.as === 'string' ? node.p.as : 'item'
  const slides: Slide[] =
    node.p?.of === undefined
      ? written.map((content, index) => ({ key: String(index), value: index, content }))
      : readKpUiRepeats(node, scope).map((repeat, index) => {
          const item = repeat.scope.get(name)
          const id = isKpUiRecord(item) ? (item.id ?? null) : item
          return {
            key: repeat.key,
            value: id !== null && isKpUiLiteral(id) ? id : index,
            content: (
              <KpUiRepeatScope name={repeat.key} scope={repeat.scope}>
                {children}
              </KpUiRepeatScope>
            )
          }
        })
  const picked = cell === null ? null : scope.get(cell)
  const at = slides.findIndex((slide) => picked !== null && slide.value === picked)
  const pickedKey = slides[at]?.key ?? null

  const measure = (): void => {
    const element = track.current
    if (element) {
      const next = edgesOf(element)
      setEdges((current) =>
        current.before === next.before && current.after === next.after ? current : next
      )
    }
  }
  useEffect(() => {
    const element = track.current
    if (!element) {
      return undefined
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [slides.length])

  // A card picked by a map or a list beside the carousel comes into view.
  useEffect(() => {
    const element = track.current
    const card =
      pickedKey === null
        ? null
        : element?.querySelector<HTMLElement>(`[data-kp-ui-slide="${CSS.escape(pickedKey)}"]`)
    if (!element || !card) {
      return
    }
    const left = card.offsetLeft - element.offsetLeft
    const visible =
      left >= element.scrollLeft &&
      left + card.offsetWidth <= element.scrollLeft + element.clientWidth
    if (!visible) {
      element.scrollTo({
        left: Math.max(0, left - 2),
        behavior: prefersLessMotion() ? 'auto' : 'smooth'
      })
    }
  }, [pickedKey])

  const step = (by: number): void => {
    const element = track.current
    if (cell !== null && slides.length > 0 && decision === null) {
      const next = slides[Math.min(slides.length - 1, Math.max(0, (at === -1 ? 0 : at) + by))]
      if (next) {
        set({ [cell]: next.value })
      }
      return
    }
    const card = element?.querySelector<HTMLElement>('[data-kp-ui-slide]')
    element?.scrollBy({
      left: by * ((card?.offsetWidth ?? 200) + 10),
      behavior: prefersLessMotion() ? 'auto' : 'smooth'
    })
  }
  const arrow =
    'absolute top-1/2 z-10 grid size-7 -translate-y-1/2 place-items-center rounded-full bg-(--kp-node) text-chat-foreground shadow-sm transition-opacity hover:bg-(--kp-node-hover) focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring'

  return (
    <div
      data-kp-ui="Carousel"
      role="group"
      aria-roledescription="carousel"
      aria-label={readKpUiText(node, 'label', scope, words) ?? undefined}
      className="group/carousel relative min-w-0"
      onKeyDown={(event) => {
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          event.preventDefault()
          step(event.key === 'ArrowLeft' ? -1 : 1)
        }
      }}
    >
      <div
        ref={track}
        onScroll={measure}
        className="scrollbar-sleek flex snap-x snap-mandatory gap-2.5 overflow-x-auto overscroll-x-contain pb-1.5"
        style={{ maskImage: maskOf(edges) }}
      >
        {slides.map((slide) => {
          const on = slide.key === pickedKey
          return (
            <div
              key={slide.key}
              data-kp-ui-slide={slide.key}
              data-picked={on || undefined}
              className={cn(
                'relative flex shrink-0 snap-start flex-col gap-1.5 rounded-xl p-3 transition-colors',
                WIDTHS[readKpUiChoice(node, 'size', KP_UI_SIZES, scope)],
                on ? 'bg-(--kp-wash)' : 'bg-(--kp-lift)',
                cell !== null && !on && decision === null && 'hover:bg-foreground/7'
              )}
            >
              {cell === null ? null : (
                <button
                  type="button"
                  aria-pressed={on}
                  aria-label={t('components.native-chat.visualBlock.pickCard', 'Pick')}
                  disabled={decision !== null}
                  onClick={() => set({ [cell]: slide.value })}
                  className="absolute inset-0 cursor-pointer rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default"
                />
              )}
              <div className="pointer-events-none relative flex min-w-0 flex-col gap-1.5 [&_:is(a,button,input,textarea,[role=slider])]:pointer-events-auto">
                {slide.content}
              </div>
            </div>
          )
        })}
      </div>
      <button
        type="button"
        tabIndex={-1}
        aria-label={t('components.native-chat.visualBlock.previousCard', 'Previous')}
        onClick={() => step(-1)}
        className={cn(
          arrow,
          '-left-1.5',
          edges.before
            ? 'opacity-0 group-hover/carousel:opacity-100'
            : 'pointer-events-none opacity-0'
        )}
      >
        <ChevronLeft aria-hidden className="size-4" />
      </button>
      <button
        type="button"
        tabIndex={-1}
        aria-label={t('components.native-chat.visualBlock.nextCard', 'Next')}
        onClick={() => step(1)}
        className={cn(
          arrow,
          '-right-1.5',
          edges.after
            ? 'opacity-0 group-hover/carousel:opacity-100'
            : 'pointer-events-none opacity-0'
        )}
      >
        <ChevronRight aria-hidden className="size-4" />
      </button>
    </div>
  )
}
