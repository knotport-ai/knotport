import React, { useEffect, useState } from 'react'
import { EmptyStateRetryButton } from './EmptyStateRetryButton'
import { OverflowTooltip } from './overflow-tooltip'
import { isTextCutOff } from './text-overflow'

/**
 * A read that failed, said in the line of text that stood in its place, with its one Try again at the
 * end. It is one text line high, so it takes a sentence's or a loading bar's place without moving
 * anything; the reason belongs in the log. Where the words don't fit, the title is cut short and shows
 * whole on hover or focus. `folds` lets it run onto a second line as a sentence does, for a place beside a
 * field that is two text lines high but too narrow for some languages' words.
 */
export function EmptyStateFailedLine({
  title,
  busy,
  onRetry,
  folds = false
}: {
  title: string
  busy?: boolean
  onRetry: () => void
  folds?: boolean
}): React.JSX.Element {
  const retry = (
    <EmptyStateRetryButton
      variant="link-quiet"
      size="inlineText"
      busy={busy}
      onClick={onRetry}
      className="shrink-0"
    />
  )
  return (
    <span
      data-empty-state=""
      data-empty-state-size="line"
      data-empty-state-kind="failed"
      className={folds ? 'block min-w-0 leading-4' : 'flex min-w-0 items-center gap-2'}
    >
      {folds ? (
        <>
          <span role="status">{title}</span> {retry}
        </>
      ) : (
        <>
          <FailedLineTitle title={title} />
          {retry}
        </>
      )}
    </span>
  )
}

/**
 * The title on its one line. Cut short, it shows whole on hover, and takes the keyboard only then so its
 * tooltip can be reached; assistive technology hears the whole sentence either way.
 */
function FailedLineTitle({ title }: { title: string }): React.JSX.Element {
  // Held outside the tooltip, which mounts the line again as it arms: the new line can take the focus back.
  const [cutOff, setCutOff] = useState(false)
  const [line, setLine] = useState<HTMLSpanElement | null>(null)
  useEffect(() => {
    if (!line || typeof ResizeObserver === 'undefined') {
      return undefined
    }
    const observer = new ResizeObserver(() => setCutOff(isTextCutOff(line)))
    observer.observe(line)
    return () => observer.disconnect()
  }, [line, title])
  return (
    <OverflowTooltip content={title} side="top">
      <span
        ref={setLine}
        role="status"
        tabIndex={cutOff ? 0 : undefined}
        className="min-w-0 truncate rounded-sm outline-none focus-visible:ring-1 focus-visible:ring-ring"
      >
        {title}
      </span>
    </OverflowTooltip>
  )
}
