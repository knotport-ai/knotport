import { ShieldCheck } from 'lucide-react'
import { EmptyState } from '@/components/ui/EmptyState'
import type { DescribedLoadFailure } from '@/lib/errors/describe-load-failure'

/**
 * A CLI sign-in that couldn't be read. Whether anyone is signed in isn't known, so the failed row takes
 * the sign-in line's place: its words start where that line's did and its Try again ends where Refresh
 * usage did, the area's one way to read the sign-in again.
 */
export function CliSignInFailedRow({
  failure,
  busy,
  onRetry
}: {
  failure: DescribedLoadFailure
  busy: boolean
  onRetry: () => void
}): React.JSX.Element {
  return (
    <div className="flex items-start gap-3 py-3">
      <ShieldCheck className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      {/* The row-size state brings its own padding; the row's edges already give it room. */}
      <div className="-mx-3 -my-2 min-w-0 flex-1">
        <EmptyState
          size="row"
          kind={failure.kind}
          title={failure.title}
          description={failure.description}
          details={failure.details}
          primaryAction={{ retry: true, busy, onClick: onRetry }}
        />
      </div>
    </div>
  )
}
