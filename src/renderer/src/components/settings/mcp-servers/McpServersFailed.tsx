// The MCP servers page when a read failed and neither the list nor the agents brought a row. The failure
// stands where the placeholder stood, over an unseen copy of it, so the answer moves nothing below it.
import React from 'react'
import { EmptyState } from '@/components/ui/EmptyState'
import type { DescribedLoadFailure } from '@/lib/errors/describe-load-failure'
import {
  McpServersPlaceholder,
  McpYoursPlaceholderRows,
  type McpServerCounts
} from './McpServersPlaceholder'

export function McpServersFailed({
  hostName,
  counts,
  failure,
  busy,
  onRetry
}: {
  hostName: string
  /** The rows the page's placeholder held. */
  counts: McpServerCounts
  failure: DescribedLoadFailure
  busy: boolean
  onRetry: () => void
}): React.JSX.Element {
  const retry = { retry: true, busy, onClick: onRetry }
  // A host remembered empty held one line, where only the row fits.
  const oneLine = counts.own === 0 && counts.plugins === 0 && counts.found === 0
  // One column as wide as the page, so the failure and its Try again stay inside it at every width. The
  // unseen copy keeps its own width, which can be wider at the narrowest window, so it holds the same
  // height, and what it holds past the page's edge is clipped.
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] overflow-clip">
      {/* Spaced as the page spaces its groups. */}
      <div aria-hidden className="invisible col-start-1 row-start-1 flex min-w-min flex-col gap-7">
        <McpServersPlaceholder hostName={hostName} counts={counts} />
      </div>
      <div className="col-start-1 row-start-1 min-w-0 self-center px-1">
        {oneLine ? (
          <EmptyState size="row" kind={failure.kind} title={failure.title} primaryAction={retry} />
        ) : (
          <EmptyState
            size="card"
            kind={failure.kind}
            title={failure.title}
            description={failure.description}
            details={failure.details}
            primaryAction={retry}
          />
        )}
      </div>
    </div>
  )
}

/**
 * A group whose read failed with none of its servers known: the failure stands where its bars stood. Only
 * the failure that offers Try again announces itself; another copy of it says the same thing silently.
 */
export function McpRowsFailed({
  bars,
  title,
  retry
}: {
  /** The bars the placeholder held for the group. */
  bars: React.ReactNode
  title: string
  retry?: { busy: boolean; onRetry: () => void }
}): React.JSX.Element {
  // One column as wide as the card's content, so the row keeps the card's inset at every width. The bars
  // keep their own width, which can be wider at the narrowest window, so they hold the same height.
  return (
    <div className="grid grid-cols-[minmax(0,1fr)]">
      {/* Its first row drops the line above it, as the card's first row does. */}
      <div
        aria-hidden
        inert
        className="invisible col-start-1 row-start-1 min-w-min [&>[data-settings-row]:first-child]:border-t-0!"
      >
        {bars}
      </div>
      <div className="col-start-1 row-start-1 self-center">
        <EmptyState
          size="row"
          kind="failed"
          title={title}
          announce={retry !== undefined}
          primaryAction={
            retry ? { retry: true, busy: retry.busy, onClick: retry.onRetry } : undefined
          }
        />
      </div>
    </div>
  )
}

/** Yours when its list couldn't be read but the agents' servers could: the row stands where its bars stood. */
export function McpYoursFailed({
  count,
  title,
  busy,
  onRetry
}: {
  /** The servers the placeholder held bars for. */
  count: number
  title: string
  busy: boolean
  onRetry: () => void
}): React.JSX.Element {
  return (
    <McpRowsFailed
      bars={<McpYoursPlaceholderRows count={count} />}
      title={title}
      retry={{ busy, onRetry }}
    />
  )
}
