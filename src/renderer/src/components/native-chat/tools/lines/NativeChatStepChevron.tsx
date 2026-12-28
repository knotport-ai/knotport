import { ChevronRight } from 'lucide-react'
import { cn } from '@/lib/class-names'

/** At a row's far right, under a pointer or focus; a step keeps it while it is open. */
export function NativeChatStepChevron({
  open,
  restsHidden = false
}: {
  open: boolean
  /** A run's own line rests without it even while open, as its steps show that. */
  restsHidden?: boolean
}): React.JSX.Element {
  return (
    <ChevronRight
      aria-hidden
      strokeWidth={1.5}
      className={cn(
        'size-3.5 shrink-0 transition-all motion-reduce:transition-none',
        open && 'rotate-90',
        (restsHidden || !open) &&
          'can-hover:opacity-0 group-hover/step:opacity-100 group-focus-visible/step:opacity-100'
      )}
    />
  )
}
