import { cn } from '@/lib/class-names'

/** Something moved here that counts nothing: a muted chat, or work nobody asked for. */
export function QuietActivityDot({ className }: { className?: string }): React.JSX.Element {
  return (
    <span
      data-quiet-activity-dot=""
      aria-hidden="true"
      className={cn('size-1.5 shrink-0 rounded-full bg-muted-foreground/50', className)}
    />
  )
}
