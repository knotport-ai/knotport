import * as React from 'react'
import { useComposedRefs } from 'radix-ui/internal'
import { cn } from '@/lib/class-names'
import { OverflowTooltip } from './overflow-tooltip'
import { isLineCutOff } from './text-overflow'

// Alpha, not a painted gradient: it holds over any surface, hover tint, glass or theme picture. A label
// that takes the keyboard's focus wears its ring outside the text, where a mask would cut it off.
const FADE_CLASSES =
  'focus-visible:text-ellipsis focus-visible:ring-1 focus-visible:outline-none data-[overflow=true]:not-focus-visible:[mask-image:linear-gradient(to_right,#000_calc(100%-min(var(--fade-width,32px),50%)),transparent)] rtl:data-[overflow=true]:not-focus-visible:[mask-image:linear-gradient(to_left,#000_calc(100%-min(var(--fade-width,32px),50%)),transparent)]'

// A tinted left sidebar has a ring color of its own.
const FOCUS_RING_CLASSES = {
  default: 'focus-visible:ring-ring',
  sidebar: 'focus-visible:ring-worktree-sidebar-ring'
}

// Straight on the node, so a resize that changes nothing else never renders the row again.
function markOverflow(element: HTMLElement | null): void {
  if (element && isLineCutOff(element)) {
    element.dataset.overflow = 'true'
  } else {
    element?.removeAttribute('data-overflow')
  }
}

// Its own component, because arming the tooltip mounts the line again and it has to be watched anew.
function FadeLine({
  ref,
  className,
  children,
  ...props
}: React.ComponentProps<'span'>): React.JSX.Element {
  const node = React.useRef<HTMLSpanElement | null>(null)
  const lineRef = useComposedRefs(ref, node)
  React.useEffect(() => {
    const element = node.current
    if (!element || typeof ResizeObserver === 'undefined') {
      return undefined
    }
    const observer = new ResizeObserver(() => markOverflow(element))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  // New text or a new weight changes how long the line is without resizing the box around it.
  React.useLayoutEffect(() => markOverflow(node.current), [children, className])
  return (
    <span
      {...props}
      ref={lineRef}
      data-slot="fade-text"
      className={cn('block min-w-0 overflow-hidden whitespace-nowrap', FADE_CLASSES, className)}
    >
      {children}
    </span>
  )
}

/**
 * One line of text that fades out at its end, only while it is too long to fit. `withTooltip` shows
 * the whole text on hover, again only while it is cut off.
 */
export function FadeText({
  fadeWidth = 32,
  tooltipContent,
  withTooltip,
  tooltipSide,
  tooltipAlign,
  onTooltipEscape,
  focusRing = 'default',
  className,
  style,
  children,
  ...props
}: React.ComponentProps<'span'> & {
  /** How much of the end fades, in pixels; never more than half of a narrow label. */
  fadeWidth?: number
  withTooltip?: boolean
  /** What the tooltip says when that is not the text itself. On its own it asks for the tooltip too. */
  tooltipContent?: React.ReactNode
  tooltipSide?: React.ComponentProps<typeof OverflowTooltip>['side']
  tooltipAlign?: React.ComponentProps<typeof OverflowTooltip>['align']
  /** Told of an Escape the tooltip takes, which the overlay around it then never gets. */
  onTooltipEscape?: React.ComponentProps<typeof OverflowTooltip>['onEscapeKeyDown']
  /** Which ring it draws where it takes the keyboard's focus. */
  focusRing?: keyof typeof FOCUS_RING_CLASSES
}): React.JSX.Element {
  const fade: React.CSSProperties & Record<'--fade-width', string> = {
    '--fade-width': `${fadeWidth}px`,
    ...style
  }
  const line = (
    <FadeLine {...props} className={cn(FOCUS_RING_CLASSES[focusRing], className)} style={fade}>
      {children}
    </FadeLine>
  )
  return (withTooltip ?? tooltipContent !== undefined) ? (
    <OverflowTooltip
      content={tooltipContent ?? children}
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
