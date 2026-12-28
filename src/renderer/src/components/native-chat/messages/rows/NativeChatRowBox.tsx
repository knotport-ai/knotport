import { useState } from 'react'
import { readPrefersReducedMotion } from '@/hooks/theme/usePrefersReducedMotion'
import { cn } from '@/lib/class-names'

/** Work older than this when its row mounts was scrolled or loaded into view, not just begun. */
const JUST_HAPPENED_MS = 2_000

/** A transcript row's measured box. A row of a live turn's work that arrives as the reader watches
 *  opens to its height with the gap above it, so what stands below is pushed, not thrown, down. */
export function NativeChatRowBox({
  latestStepAt,
  className,
  children,
  ref,
  ...box
}: React.ComponentProps<'div'> & {
  /** When the newest step it draws began or ended; null for a row that is not a live turn's work. */
  latestStepAt: () => number | null
}): React.JSX.Element {
  const [opening, setOpening] = useState(() => {
    const at = latestStepAt()
    return (
      at !== null && Math.abs(Date.now() - at) < JUST_HAPPENED_MS && !readPrefersReducedMotion()
    )
  })
  return (
    // The opening row's negative margin has to reach the gap before the box, so it cannot be a flow root.
    <div {...box} ref={ref} className={cn('w-full', !opening && className)}>
      <div
        className={cn(opening && 'native-chat-step-open')}
        onAnimationEnd={(event) => {
          if (event.target === event.currentTarget) {
            setOpening(false)
          }
        }}
      >
        <div className="min-w-0">{children}</div>
      </div>
    </div>
  )
}
