import React from 'react'
import { EmptyStateRetryButton } from './EmptyStateRetryButton'

/**
 * A read that failed, said in the line of text that stood in its place, with its one Try again at the
 * end. It is one text line high, so it takes a sentence's or a loading bar's place without moving
 * anything; the reason belongs in the log. `folds` lets it run onto a second line as a sentence does, for
 * a place beside a field that is two text lines high but too narrow for some languages' words.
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
          <span role="status" className="min-w-0 truncate">
            {title}
          </span>
          {retry}
        </>
      )}
    </span>
  )
}
