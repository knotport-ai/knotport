import * as React from 'react'
import { useComposedRefs } from 'radix-ui/internal'
import { useIntlLocale } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { SmartEllipsisMode } from '../../../../shared/text/middle-ellipsis'
import { OverflowTooltip } from './overflow-tooltip'
import { keepFitted } from './smart-truncate-fit'

// The whole text stays in the line and keeps its width, so a shortened label takes the room the whole one
// would, grows back when it gets more, and is read aloud and copied whole. The short one is drawn over it,
// from where the whole one starts: a button would center it.
const LINE_CLASSES =
  "grid min-w-0 grid-cols-[minmax(0,1fr)] overflow-hidden whitespace-nowrap data-shortened:text-start data-shortened:after:col-start-1 data-shortened:after:row-start-1 data-shortened:after:content-[attr(data-shortened)/'']"
// The page's own ellipsis stands in until the text is measured.
const WHOLE_CLASSES =
  'col-start-1 row-start-1 truncate [[data-shortened]>&]:forced-color-adjust-none [[data-shortened]>&]:text-transparent [[data-shortened]>&]:selection:bg-[Highlight] [[data-shortened]>&]:selection:text-transparent'
// A link underlines what it holds, seen or not, except in a box of its own.
const WHOLE_TEXT_CLASSES = '[[data-shortened]_&]:inline-block'

// Its own component, because arming the tooltip mounts the line again and it has to be watched anew.
function SmartLine({
  ref,
  text,
  mode,
  className,
  ...props
}: Omit<React.ComponentProps<'span'>, 'children'> & {
  text: string
  mode: SmartEllipsisMode
}): React.JSX.Element {
  const locale = useIntlLocale()
  const node = React.useRef<HTMLSpanElement | null>(null)
  const lineRef = useComposedRefs(ref, node)
  // `className`: a new weight or size changes how long the text is without resizing the box around it.
  React.useLayoutEffect(
    () => (node.current ? keepFitted(node.current, { text, mode, locale }) : undefined),
    [text, mode, locale, className]
  )
  return (
    <span
      {...props}
      ref={lineRef}
      data-slot="smart-truncate"
      // Paths and addresses read from the left in every language.
      dir={mode === 'middle' ? undefined : 'ltr'}
      className={cn(LINE_CLASSES, className)}
    >
      <span className={WHOLE_CLASSES}>
        <span className={WHOLE_TEXT_CLASSES}>{text}</span>
      </span>
    </span>
  )
}

/**
 * One line of text that, while it is too long to fit, is shortened where it says least instead of at its
 * end. `middle` keeps both ends of a name, `path` the last part of a path or branch, `email` the name
 * before "@", and `url` the site and the page, pull request or issue. The whole text shows on hover, again
 * only while it is shortened.
 */
export function SmartTruncate({
  text,
  mode = 'middle',
  withTooltip = true,
  tooltipContent,
  tooltipSide,
  tooltipAlign,
  onTooltipEscape,
  ...props
}: Omit<React.ComponentProps<'span'>, 'children'> & {
  text: string
  mode?: SmartEllipsisMode
  /** Off where the row around it already shows the whole text on hover. */
  withTooltip?: boolean
  /** What the tooltip says when that is not the text itself. */
  tooltipContent?: React.ReactNode
  tooltipSide?: React.ComponentProps<typeof OverflowTooltip>['side']
  tooltipAlign?: React.ComponentProps<typeof OverflowTooltip>['align']
  /** Told of an Escape the tooltip takes, which the overlay around it then never gets. */
  onTooltipEscape?: React.ComponentProps<typeof OverflowTooltip>['onEscapeKeyDown']
}): React.JSX.Element {
  const line = <SmartLine {...props} text={text} mode={mode} />
  return withTooltip ? (
    <OverflowTooltip
      content={tooltipContent ?? text}
      side={tooltipSide}
      align={tooltipAlign}
      onEscapeKeyDown={onTooltipEscape}
    >
      {line}
    </OverflowTooltip>
  ) : (
    line
  )
}
