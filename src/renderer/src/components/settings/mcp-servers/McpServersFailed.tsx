// The MCP servers page when a read failed and neither the list nor the agents brought a row. The failure
// stands where the placeholder stood, over an unseen copy of it, so the answer moves nothing below it.
import React from 'react'
import { EmptyState } from '@/components/ui/EmptyState'
import type { DescribedLoadFailure } from '@/lib/errors/describe-load-failure'
import { McpServersPlaceholder, type McpServerCounts } from './McpServersPlaceholder'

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
  return (
    <div className="grid">
      {/* Spaced as the page spaces its groups. */}
      <div aria-hidden className="invisible col-start-1 row-start-1 flex flex-col gap-7">
        <McpServersPlaceholder hostName={hostName} counts={counts} />
      </div>
      <div className="col-start-1 row-start-1 self-center px-1">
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
