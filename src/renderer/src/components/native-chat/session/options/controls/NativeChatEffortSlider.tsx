import { WeightStableLabel } from '@/components/ui/weight-stable-label'
import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { cn } from '@/lib/class-names'

/** `label` is the compact pill text; `name`, when given, is what assistive tech announces. */
export type NativeChatEffortStop = { value: string; label: string; name?: string }

type NativeChatEffortSliderProps = {
  /** Levels weakest first; hidden when fewer than 2 switchable choices exist. */
  stops: readonly NativeChatEffortStop[]
  value: string | undefined
  onValueChange: (value: string) => void
  ariaLabel: string
  disabled?: boolean
  /** A mode that overrides the level (Ultracode) is on: the level shows but reads as inactive. */
  dimmed?: boolean
  /** A write is in flight: input waits, and the picked stop holds so the indicator does not jump back. */
  busy?: boolean
  className?: string
}

const KEY_STEPS: Readonly<Record<string, number>> = {
  ArrowRight: 1,
  ArrowDown: 1,
  ArrowLeft: -1,
  ArrowUp: -1
}

export function NativeChatEffortSlider({
  stops,
  value,
  onValueChange,
  ariaLabel,
  disabled,
  dimmed,
  busy,
  className
}: NativeChatEffortSliderProps): React.JSX.Element | null {
  const trackRef = useRef<HTMLDivElement>(null)
  const buttonRefs = useRef<(HTMLButtonElement | null)[]>([])
  const [picked, setPicked] = useState<{ index: number; from: string | undefined } | null>(null)
  const [metrics, setMetrics] = useState<{ x: number; width: number } | null>(null)

  const count = stops.length
  const off = Boolean(disabled) || count < 2
  const valueIndex = stops.findIndex((stop) => stop.value === value)
  const activeIndex = picked && picked.from === value && busy ? picked.index : valueIndex
  const focusableIndex = Math.max(activeIndex, 0)
  const stopsKey = stops.map((stop) => `${stop.value}:${stop.label}`).join('\u0000')

  useLayoutEffect(() => {
    if (off || activeIndex < 0) {
      setMetrics(null)
      return
    }
    const track = trackRef.current
    const measure = (): void => {
      const button = buttonRefs.current[activeIndex]
      if (!button || button.offsetWidth <= 0) {
        setMetrics(null)
        return
      }
      const x = button.offsetLeft
      const width = button.offsetWidth
      setMetrics((prev) => (prev && prev.x === x && prev.width === width ? prev : { x, width }))
    }
    measure()
    if (!track || typeof ResizeObserver === 'undefined') {
      return
    }
    const observer = new ResizeObserver(measure)
    observer.observe(track)
    return () => observer.disconnect()
  }, [off, activeIndex, stopsKey])

  if (off) {
    return null
  }

  const commit = (next: number): void => {
    const stop = stops[next]
    if (!stop || busy || (next === activeIndex && stop.value === value && !dimmed)) {
      return
    }
    setPicked({ index: next, from: value })
    onValueChange(stop.value)
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, currentIndex: number): void => {
    const step = KEY_STEPS[event.key]
    if (step === undefined && event.key !== 'Home' && event.key !== 'End') {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    if (busy) {
      return
    }
    const base = activeIndex >= 0 ? activeIndex : currentIndex
    const next =
      step !== undefined
        ? activeIndex < 0
          ? step > 0
            ? 0
            : count - 1
          : Math.min(count - 1, Math.max(0, base + step))
        : event.key === 'Home'
          ? 0
          : count - 1
    buttonRefs.current[next]?.focus()
    commit(next)
  }

  const indicatorStyle =
    activeIndex < 0
      ? { width: '0px', transform: 'translateX(0px)' }
      : metrics
        ? { width: `${metrics.width}px`, transform: `translateX(${metrics.x}px)` }
        : {
            left: '2px',
            width: `calc((100% - 4px) / ${count})`,
            transform: `translateX(${activeIndex * 100}%)`
          }

  return (
    <div
      ref={trackRef}
      role="radiogroup"
      aria-label={ariaLabel}
      data-effort-segmented=""
      className={cn(
        'relative flex min-w-0 flex-1 items-center rounded-[7px] bg-foreground/7 p-0.5 select-none',
        dimmed && 'opacity-50',
        className
      )}
    >
      <span
        aria-hidden="true"
        data-effort-pill-indicator=""
        style={indicatorStyle}
        className={cn(
          'pointer-events-none absolute inset-y-0.5 left-0 rounded-[5px] bg-background shadow-xs inset-ring-1 inset-ring-foreground/10 dark:bg-accent/80',
          'transition-[transform,width] duration-150 ease-(--ease-out-strong) motion-reduce:transition-none',
          activeIndex < 0 && 'invisible'
        )}
      />
      {stops.map((stop, stopIndex) => {
        const selected = stopIndex === activeIndex
        return (
          <button
            key={stop.value}
            ref={(node) => {
              buttonRefs.current[stopIndex] = node
            }}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={stop.name && stop.name !== stop.label ? stop.name : undefined}
            title={stop.name && stop.name !== stop.label ? stop.name : undefined}
            data-effort-stop={stop.value}
            tabIndex={stopIndex === focusableIndex ? 0 : -1}
            disabled={busy}
            onClick={() => commit(stopIndex)}
            onKeyDown={(event) => handleKeyDown(event, stopIndex)}
            className={cn(
              'relative z-10 flex h-6 flex-auto shrink-0 items-center justify-center rounded-[5px] px-1.5 text-xs whitespace-nowrap transition-colors duration-150 outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none',
              selected
                ? 'font-medium text-foreground'
                : 'font-normal text-muted-foreground hover:text-foreground',
              busy ? 'cursor-wait' : 'cursor-pointer'
            )}
          >
            <WeightStableLabel weight={500}>{stop.label}</WeightStableLabel>
          </button>
        )
      })}
    </div>
  )
}
