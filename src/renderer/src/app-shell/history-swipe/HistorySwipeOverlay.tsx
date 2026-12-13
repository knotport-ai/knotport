import { useEffect, useSyncExternalStore } from 'react'
import { ArrowLeft, ArrowRight } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store'
import { historySwipeController } from './history-swipe-controller'
import { historySwipeSupported } from './history-swipe-support'

const GLASS =
  'bg-(--floating-glass-surface) shadow-(--floating-glass-shadow) [-webkit-backdrop-filter:var(--floating-glass-filter)] [backdrop-filter:var(--floating-glass-filter)]'

/** The edge indicator for two-finger history swipes; the controller moves it, React only styles it. */
export function HistorySwipeOverlay(): React.JSX.Element | null {
  const enabled = useAppStore(
    (state) => Boolean(state.settings) && state.settings?.historySwipeNavigation !== false
  )
  const indicator = useSyncExternalStore(
    historySwipeController.subscribe,
    historySwipeController.getSnapshot
  )
  // Subscribe before turning the gesture on, so main's first answer is not missed.
  useEffect(() => (historySwipeSupported ? historySwipeController.connect() : undefined), [])
  useEffect(() => {
    if (historySwipeSupported) {
      historySwipeController.setEnabled(enabled)
    }
  }, [enabled])

  if (!indicator) {
    return null
  }
  const Icon = indicator.direction === 'back' ? ArrowLeft : ArrowRight
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed z-50 overflow-hidden"
      style={indicator.bounds}
    >
      <div
        ref={historySwipeController.attachIndicator}
        data-history-swipe-indicator={indicator.direction}
        className={cn(
          'absolute top-1/2 flex size-9 items-center justify-center rounded-full transition-[scale,background-color,color] duration-150 ease-out motion-reduce:scale-100',
          indicator.direction === 'back' ? 'left-0' : 'right-0',
          indicator.armed ? 'scale-100 bg-primary text-primary-foreground' : cn('scale-90', GLASS),
          indicator.disabled ? 'text-muted-foreground' : !indicator.armed && 'text-foreground'
        )}
      >
        <Icon className={cn('size-4', indicator.disabled && 'opacity-50')} />
      </div>
    </div>
  )
}
