import { useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react'
import { flushSync } from 'react-dom'
import { cn } from '@/lib/class-names'
import { nearestEffortStop } from './effort-slider-spring'
import { useEffortSliderGrip } from './use-effort-slider-grip'
import { EFFORT_STOP_INSET, useEffortSliderMotion } from './use-effort-slider-motion'
import { sayNativeChatSessionOptionTranslated as say } from './native-chat-session-option-labels-text'

/** `label` is the compact readout; `name`, when given, is what assistive tech announces. */
export type NativeChatEffortStop = { value: string; label: string; name?: string }

type NativeChatEffortSliderProps = {
  /** Levels weakest first; with fewer than 2 the bare track holds the place and takes no input. */
  stops: readonly NativeChatEffortStop[]
  value: string | undefined
  onValueChange: (value: string) => void
  ariaLabel: string
  disabled?: boolean
  /** Why there is nothing to set, under the track. */
  note?: string
  /** A mode that overrides the level (Ultracode) is on: the level shows but reads as inactive. */
  dimmed?: boolean
  /** A write is in flight: input waits, and the picked stop holds so the thumb does not jump back. */
  busy?: boolean
}

const KEY_STEPS: Readonly<Record<string, number>> = {
  ArrowRight: 1,
  ArrowUp: 1,
  ArrowLeft: -1,
  ArrowDown: -1
}

const NO_LEVEL = '—'
const STOP_RUN: CSSProperties = { left: EFFORT_STOP_INSET, right: EFFORT_STOP_INSET }

function EffortTicks({ count, className }: { count: number; className: string }) {
  return (
    <span className="absolute inset-y-0" style={STOP_RUN}>
      {Array.from({ length: count }, (_, stop) => (
        <span
          key={stop}
          className={cn('absolute top-1/2 size-[3px] -translate-1/2 rounded-full', className)}
          style={{ left: `${(stop / (count - 1)) * 100}%` }}
        />
      ))}
    </span>
  )
}

/** The effort level on one full-width track, always 58px tall, so a change of model moves nothing. */
export function NativeChatEffortSlider({
  stops,
  value,
  onValueChange,
  ariaLabel,
  disabled,
  note,
  dimmed,
  busy
}: NativeChatEffortSliderProps): React.JSX.Element {
  const [picked, setPicked] = useState<{ index: number; from: string | undefined } | null>(null)

  const count = stops.length
  const bare = count < 2
  const off = Boolean(disabled) || bare
  const valueIndex = stops.findIndex((stop) => stop.value === value)
  const activeIndex = picked && picked.from === value && busy ? picked.index : valueIndex
  const stopsKey = bare ? '' : stops.map((stop) => stop.value).join('\u0000')
  const { motion, carrier, thumb, fill, track, readout } = useEffortSliderMotion(
    Math.max(0, activeIndex),
    count,
    stopsKey
  )
  const { held, ...grip } = useEffortSliderGrip(motion.release, off ? null : stopsKey)
  const shownIndex = bare ? -1 : off ? valueIndex : (held ?? activeIndex)
  const shown = stops[shownIndex]

  const commit = (next: number): void => {
    const stop = stops[next]
    if (!stop || busy || (next === activeIndex && stop.value === value && !dimmed)) {
      return
    }
    setPicked({ index: next, from: value })
    onValueChange(stop.value)
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const step = KEY_STEPS[event.key]
    if (step === undefined && event.key !== 'Home' && event.key !== 'End') {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    if (off || busy || grip.isHeld()) {
      return
    }
    if (step === undefined) {
      commit(event.key === 'Home' ? 0 : count - 1)
    } else if (activeIndex < 0) {
      commit(step > 0 ? 0 : count - 1)
    } else {
      commit(Math.min(count - 1, Math.max(0, activeIndex + step)))
    }
  }

  const pointerRatio = (event: PointerEvent<HTMLDivElement>): number => {
    const box = event.currentTarget.getBoundingClientRect()
    const run = box.width - EFFORT_STOP_INSET * 2
    return run > 0 ? (event.clientX - box.left - EFFORT_STOP_INSET) / run : 0
  }
  return (
    <div className="flex h-[58px] min-w-0 flex-1 flex-col justify-between select-none">
      <div className="flex h-[18px] items-center justify-between gap-2 whitespace-nowrap">
        <span className="flex min-w-0 items-center gap-2 text-xs">
          <span className="text-muted-foreground">{ariaLabel}</span>
          <span
            ref={readout}
            aria-hidden="true"
            data-effort-readout=""
            className={cn(
              'inline-block min-w-[74px] origin-left font-semibold',
              shown && !dimmed && !off ? 'text-foreground' : 'text-muted-foreground'
            )}
          >
            {shown?.label ?? (bare ? NO_LEVEL : say('notSet'))}
          </span>
        </span>
        <span aria-hidden="true" className="text-2xs text-muted-foreground tabular-nums">
          {shown ? `${shownIndex + 1} / ${count}` : null}
        </span>
      </div>
      <div
        role="slider"
        tabIndex={off ? -1 : 0}
        aria-label={ariaLabel}
        aria-valuemin={0}
        aria-valuemax={Math.max(0, count - 1)}
        aria-valuenow={Math.max(0, shownIndex)}
        aria-valuetext={
          shown ? (shown.name ?? shown.label) : bare ? note || NO_LEVEL : say('notSet')
        }
        aria-disabled={off || undefined}
        aria-busy={busy || undefined}
        data-effort-slider=""
        className={cn(
          'group/effort relative flex h-6 touch-none items-center outline-none transition-opacity duration-150 motion-reduce:transition-none',
          off
            ? 'opacity-35'
            : busy
              ? 'cursor-wait'
              : held === null
                ? 'cursor-grab'
                : 'cursor-grabbing',
          dimmed && !off && 'opacity-45'
        )}
        onKeyDown={handleKeyDown}
        onPointerDown={(event) => {
          if (off || busy || event.button !== 0 || grip.isHeld()) {
            return
          }
          const ratio = pointerRatio(event)
          const next = nearestEffortStop(ratio, count)
          grip.take(event.pointerId, event.currentTarget, next)
          motion.press(ratio, next)
        }}
        onPointerMove={(event) => {
          if (!grip.isHeldBy(event.pointerId)) {
            return
          }
          const ratio = pointerRatio(event)
          const next = nearestEffortStop(ratio, count)
          motion.follow(ratio, next)
          if (next !== held) {
            // The readout and the announced level change with the thumb, not a frame after it.
            flushSync(() => grip.setHeld(next))
          }
        }}
        onPointerUp={(event) => {
          if (grip.isHeldBy(event.pointerId)) {
            const next = nearestEffortStop(pointerRatio(event), count)
            grip.letGo(event.pointerId)
            commit(next)
          }
        }}
        onPointerCancel={(event) => grip.letGo(event.pointerId)}
        onLostPointerCapture={(event) => grip.letGo(event.pointerId)}
      >
        <div
          ref={track}
          className="effort-slider-track relative h-[7px] w-full rounded-full bg-foreground/9"
        >
          {bare ? null : (
            <>
              <EffortTicks count={count} className="bg-foreground/22" />
              <div
                ref={fill}
                className={cn(
                  'absolute inset-0 rounded-full bg-foreground',
                  shownIndex < 0 && 'invisible'
                )}
              >
                <EffortTicks count={count} className="bg-background/50" />
              </div>
            </>
          )}
        </div>
        {bare ? null : (
          <div
            ref={carrier}
            className="pointer-events-none absolute top-1/2 h-0"
            style={STOP_RUN}
            data-effort-carrier=""
          >
            <span
              ref={thumb}
              className={cn(
                'effort-slider-thumb absolute -top-2 -left-2.5 h-4 w-5 rounded-full bg-background group-focus-visible/effort:outline-2 group-focus-visible/effort:outline-offset-2 group-focus-visible/effort:outline-ring dark:bg-foreground',
                shownIndex < 0 && 'opacity-50'
              )}
            />
          </div>
        )}
      </div>
      <div
        aria-hidden="true"
        className="flex h-3.5 items-center justify-between gap-2 text-3xs whitespace-nowrap text-muted-foreground"
      >
        {bare || (off && note) ? (
          <span className="min-w-0 truncate">{note}</span>
        ) : (
          <>
            <span>{stops[0]?.label}</span>
            <span>{stops.at(-1)?.label}</span>
          </>
        )}
      </div>
    </div>
  )
}
