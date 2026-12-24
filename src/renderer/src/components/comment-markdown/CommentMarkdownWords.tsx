import { createContext, Fragment, useContext, useState, type ComponentProps } from 'react'
import type { ExtraProps } from 'react-markdown'
import { markdownWordTokens, type MarkdownFadeHold } from './comment-markdown-word-fade'

/** Reading the selection flushes layout, so one listener keeps the selected range. A Range is
 *  live, so testing it against a node later touches only the DOM tree. */
let selectedRange: Range | null = null
let rangeWatchers = 0
function readDocumentRange(): void {
  const selection = document.getSelection()
  selectedRange =
    selection && !selection.isCollapsed && selection.rangeCount > 0 ? selection.getRangeAt(0) : null
}

/** The content offsets of the fading word groups a selected range reaches in `root`, in their
 *  words or the plain text before them, whose nodes the selection would lose as the fade window
 *  moves on; current while watched. */
export function selectedFadingWords(root: Element | null): MarkdownFadeHold | undefined {
  const range = selectedRange
  if (root === null || range?.intersectsNode(root) !== true) {
    return undefined
  }
  let hold: MarkdownFadeHold | undefined
  for (const words of root.querySelectorAll<HTMLElement>('[data-word-group]')) {
    if (range.intersectsNode(words)) {
      const from = Number(words.dataset.fadeStart)
      const to = Number(words.dataset.fadeEnd)
      if (Number.isFinite(from) && Number.isFinite(to)) {
        hold = { from: Math.min(hold?.from ?? from, from), to: Math.max(hold?.to ?? to, to) }
      }
    }
  }
  return hold
}

export function watchDocumentRange(): () => void {
  if (rangeWatchers++ === 0) {
    readDocumentRange()
    document.addEventListener('selectionchange', readDocumentRange)
  }
  return () => {
    if (--rangeWatchers === 0) {
      document.removeEventListener('selectionchange', readDocumentRange)
    }
  }
}

/** When the word at a content offset was first shown, so drawing it again in another element
 *  picks its fade up where it was instead of playing it again. */
export const MarkdownWordBirthContext = createContext<((offset: number) => number) | null>(null)

/** Whether arriving words get an element each, to animate. Otherwise each is a text node of its own: a word keeps its
 *  node just the same, and a long reply adds no elements for styles and layout to visit. */
export const MarkdownWordElementsContext = createContext(true)

/** Far enough back that any fade is over. */
const SETTLED_DELAY_MS = -10_000

type WordStyle = React.CSSProperties & { '--word-delay': string }

function wordStyle(bornAt: number | undefined): WordStyle | undefined {
  return bornAt === undefined
    ? undefined
    : {
        '--word-delay': `${Math.max(SETTLED_DELAY_MS, Math.round(bornAt - performance.now()))}ms`
      }
}

function FadingWord({ offset, children }: { offset: number; children: string }): React.JSX.Element {
  const bornAt = useContext(MarkdownWordBirthContext)
  // Fixed at mount: a delay that moved while the fade runs would make it jump.
  const [style] = useState(() => wordStyle(bornAt?.(offset)))
  return (
    <span data-word="" style={style}>
      {children}
    </span>
  )
}

/** A text node of a fading block: text before the fade window stays plain, and each word in the
 *  window is a span keyed by its offset, so it keeps its node as older words leave the window. */
export function CommentMarkdownWords({
  node,
  children,
  ...props
}: ComponentProps<'span'> & ExtraProps): React.ReactNode {
  const drawsWords = useContext(MarkdownWordElementsContext)
  const from = node?.properties.dataFadeFrom
  if (typeof from !== 'number') {
    return <span {...props}>{children}</span>
  }
  const text = String(children ?? '')
  const start = Number(node?.properties.dataFadeOffset ?? 0) + from
  return (
    <span data-word-group="" data-fade-start={start} data-fade-end={start - from + text.length}>
      {text.slice(0, from)}
      {markdownWordTokens(text.slice(from)).map(({ value, offset }) =>
        value.trim() === '' ? (
          value
        ) : !drawsWords ? (
          <Fragment key={start + offset}>{value}</Fragment>
        ) : (
          <FadingWord key={start + offset} offset={start + offset}>
            {value}
          </FadingWord>
        )
      )}
    </span>
  )
}
