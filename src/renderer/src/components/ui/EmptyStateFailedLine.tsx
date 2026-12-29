import React from 'react'
import { EmptyStateRetryButton } from './EmptyStateRetryButton'

/**
 * A read that failed, said in the line of text that stood in its place, with its one Try again at the
 * end. It is one text line high, so it takes a sentence's or a loading bar's place without moving
 * anything; the reason belongs in the log.
 */
export function EmptyStateFailedLine({
  title,
  busy,
  onRetry
}: {
  title: string
  busy?: boolean
  onRetry: () => void
}): React.JSX.Element {
  return (
    <span
      data-empty-state=""
      data-empty-state-size="line"
      data-empty-state-kind="failed"
      className="flex min-w-0 items-center gap-2"
    >
      <span role="status" className="min-w-0 truncate">
        {title}
      </span>
      <EmptyStateRetryButton
        variant="link-quiet"
        size="inlineText"
        busy={busy}
        onClick={onRetry}
        className="shrink-0"
      />
    </span>
  )
}
