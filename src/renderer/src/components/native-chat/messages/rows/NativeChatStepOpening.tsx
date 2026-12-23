import { createContext, useContext, useState } from 'react'
import { readPrefersReducedMotion } from '@/hooks/theme/usePrefersReducedMotion'
import { cn } from '@/lib/class-names'

/** A step older than this when its line mounts was scrolled or loaded into view, not just finished. */
const JUST_ENDED_MS = 2_000

/** The whole row is opening, so the lines it mounts with need no motion of their own. */
const RowOpeningContext = createContext(false)

export function stepJustEnded(endedAt: number | null | undefined): boolean {
  return endedAt != null && Math.abs(Date.now() - endedAt) < JUST_ENDED_MS
}

function useOpening(starts: () => boolean): [boolean, React.AnimationEventHandler] {
  const [opening, setOpening] = useState(() => starts() && !readPrefersReducedMotion())
  return [
    opening,
    (event) => {
      if (event.target === event.currentTarget) {
        setOpening(false)
      }
    }
  ]
}

/** A printed step: its line opens to its height over 300ms, so what stands below is pushed, not
 *  thrown, down. Only a step that ends while the reader watches opens. */
export function NativeChatStepOpening({
  endedAt,
  live,
  afterProse = false,
  children
}: {
  endedAt: number | null | undefined
  live: boolean
  /** The run's gap under its row's words opens with it. */
  afterProse?: boolean
  children: React.ReactNode
}): React.JSX.Element {
  const rowOpens = useContext(RowOpeningContext)
  const [opening, onAnimationEnd] = useOpening(() => live && !rowOpens && stepJustEnded(endedAt))
  return (
    <div
      className={cn(opening && 'native-chat-step-open')}
      data-gap={opening && afterProse ? 'prose' : undefined}
      onAnimationEnd={onAnimationEnd}
    >
      <div className="min-w-0">{children}</div>
    </div>
  )
}

/** A transcript row's measured box. A row that arrives as a step just ended opens with the gap above it. */
export function NativeChatRowBox({
  stepEndedAt,
  className,
  children,
  ref,
  ...box
}: React.ComponentProps<'div'> & {
  /** When the newest step it prints ended; null for a row that is not a live turn's printed steps. */
  stepEndedAt: () => number | null
}): React.JSX.Element {
  const [opening, onAnimationEnd] = useOpening(() => stepJustEnded(stepEndedAt()))
  return (
    // The opening row's negative margin has to reach the gap before the box, so it cannot be a flow root.
    <div {...box} ref={ref} className={cn('w-full', !opening && className)}>
      <RowOpeningContext.Provider value={opening}>
        <div
          className={cn(opening && 'native-chat-step-open')}
          data-gap={opening ? 'row' : undefined}
          onAnimationEnd={onAnimationEnd}
        >
          <div className="min-w-0">{children}</div>
        </div>
      </RowOpeningContext.Provider>
    </div>
  )
}
