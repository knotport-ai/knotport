import { cn } from '@/lib/class-names'
import { SkeletonLine, SkeletonText } from '@/components/ui/skeleton'

/** A sign-in's first line that can carry a badge, one height with and without it. */
export const CLI_SIGN_IN_TAGGED_LINE_CLASS = 'flex min-h-5 flex-wrap items-center gap-1.5'

/** The two lines about a CLI's sign-in on this computer until it is read once: the usual words, as bars. */
export function CliSignInPlaceholder({
  title,
  tagged = false,
  detail,
  loadingLabel
}: {
  title: string
  /** The first line can carry a plan badge, which is taller than its words. */
  tagged?: boolean
  detail: string
  loadingLabel: string
}): React.JSX.Element {
  return (
    <>
      <p className={cn('text-xs font-medium', tagged && CLI_SIGN_IN_TAGGED_LINE_CLASS)}>
        <SkeletonText>{title}</SkeletonText>
        <span role="status" className="sr-only">
          {loadingLabel}
        </span>
      </p>
      <p className="text-xs text-muted-foreground">
        <SkeletonText>{detail}</SkeletonText>
      </p>
    </>
  )
}

/** Usage as bars while a new account's is on its way, with as many lines as the account before it had. */
export function CliUsagePlaceholder({
  rows,
  tagged = false,
  notes,
  loadingLabel
}: {
  rows: number
  /** Each figure is a badge, which has padding above and below its words. */
  tagged?: boolean
  /** Plain lines below the figures, such as when they reset. */
  notes: number
  loadingLabel: string
}): React.JSX.Element {
  // An account without figures still has a line to say why.
  const lines = Math.max(rows + notes, 1)
  return (
    <div className={cn('text-xs', tagged ? 'space-y-1.5' : 'space-y-1')}>
      <span role="status" className="sr-only">
        {loadingLabel}
      </span>
      {Array.from({ length: lines }, (_, line) => (
        <div key={line} className={cn(tagged && line < rows && 'py-0.5')}>
          <SkeletonLine width={140} />
        </div>
      ))}
    </div>
  )
}
