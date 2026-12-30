import * as React from 'react'
import { Loader2 } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { LoadingSpinner } from './LoadingSpinner'

// The idle content owns the intrinsic size in both states, including localized labels.
export function BusyButtonLabel({
  busy,
  busyLabel,
  children
}: {
  busy: boolean
  busyLabel?: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <span className="relative inline-flex items-center">
      <span
        className={busy ? 'opacity-0' : undefined}
        aria-hidden={busy && busyLabel ? true : undefined}
      >
        {children}
      </span>
      {busy ? (
        <span className="absolute inset-0 flex items-center justify-center">
          <LoadingSpinner className="size-3.5" />
          {busyLabel ? <span className="sr-only">{busyLabel}</span> : null}
        </span>
      ) : null}
    </span>
  )
}

/** An svg, or a component drawing one, as opposed to text or a host element holding the label. */
function isIconElement(node: React.ReactNode): node is React.ReactElement<{ className?: string }> {
  return (
    React.isValidElement(node) &&
    (node.type === 'svg' || (typeof node.type !== 'string' && node.type !== React.Fragment))
  )
}

const LAYER_CLASS =
  'col-start-1 row-start-1 inline-flex min-w-0 items-center justify-center gap-[inherit]'

/**
 * What a Button draws once it has a `busy` prop. The idle label and the busy label share one grid cell,
 * so the button is as wide as the wider of the two in every language and never resizes. A leading icon
 * keeps its place and turns into the spinner; without one, the spinner leads the busy label. An icon
 * button swaps its only icon, and its `aria-label` stays its name.
 */
export function BusyButtonContent({
  busy,
  busyLabel,
  busyShows = 'words',
  iconOnly,
  children
}: {
  busy: boolean
  busyLabel?: React.ReactNode
  busyShows?: 'words' | 'spinner'
  iconOnly: boolean
  children: React.ReactNode
}): React.JSX.Element {
  const parts = React.Children.toArray(children)
  const [first, ...rest] = parts
  const icon = isIconElement(first) && (iconOnly || rest.length > 0) ? first : null
  const label = icon ? rest : parts
  const hasBusyLabel = busyLabel !== undefined && busyLabel !== null
  const showsWords = hasBusyLabel && busyShows === 'words'
  // Without words to show, the busy state only needs the icon's place, or the label's.
  const hidesLabel = busy && (showsWords || !icon)
  return (
    <>
      {icon && busy
        ? // The caller's size on the icon applies to what replaces it.
          React.createElement(LoadingSpinner, { className: icon.props.className })
        : icon}
      {label.length > 0 ? (
        <span
          data-slot="button-label"
          className={cn(
            'inline-grid min-w-0 gap-[inherit]',
            icon ? 'justify-items-start' : 'justify-items-center'
          )}
        >
          <span
            data-button-layer="idle"
            aria-hidden={busy && hasBusyLabel ? true : undefined}
            // With no busy label to replace it, the idle one stays the button's name.
            className={cn(LAYER_CLASS, hidesLabel && (showsWords ? 'invisible' : 'opacity-0'))}
          >
            {label}
          </span>
          {showsWords || !icon ? (
            <span
              data-button-layer="busy"
              aria-hidden={busy ? undefined : true}
              className={cn(LAYER_CLASS, !busy && 'invisible')}
            >
              {/* A still glyph holds the spinner's place while idle, without an animation to run. */}
              {icon ? null : busy ? <LoadingSpinner /> : <Loader2 aria-hidden />}
              {showsWords ? busyLabel : null}
            </span>
          ) : null}
          {busy && hasBusyLabel && !showsWords ? (
            <span className="sr-only">{busyLabel}</span>
          ) : null}
        </span>
      ) : null}
    </>
  )
}
