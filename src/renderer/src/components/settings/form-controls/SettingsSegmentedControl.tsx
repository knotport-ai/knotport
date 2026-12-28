import { useRef, useState } from 'react'
import type React from 'react'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../ui/tooltip'
import { WeightStableLabel } from '../../ui/weight-stable-label'
import { cn } from '@/lib/class-names'

type SegmentedOption<T extends string | number> = {
  value: T
  /** A label with its own markup wraps its text in WeightStableLabel: the picked segment is medium. */
  label: React.ReactNode
  disabled?: boolean
  ariaLabel?: string
  tooltip?: React.ReactNode
}

type SettingsSegmentedControlProps<T extends string | number> = {
  /** Null while it is still being read: the control keeps its place and nothing looks picked. */
  value: T | null
  onChange: (value: T) => void
  options: readonly SegmentedOption<T>[]
  ariaLabel?: string
  ariaLabelledBy?: string
  ariaDescribedBy?: string
  size?: 'icon' | 'sm' | 'md'
  equalWidth?: boolean
  wrap?: boolean
  overlayTooltip?: boolean
  /** The whole choice is off for now, such as while a pick saves. An option that can't be picked sets its own. */
  disabled?: boolean
  /** `focus`: arrows only move between segments, for a choice that costs something as soon as it is made. */
  arrowKeys?: 'pick' | 'focus'
}

function findNextEnabledIndex<T extends string | number>(
  options: readonly SegmentedOption<T>[],
  startIndex: number,
  step: 1 | -1 | 'first' | 'last'
): number {
  const count = options.length
  if (count === 0) {
    return -1
  }
  if (step === 'first') {
    return options.findIndex((opt) => !opt.disabled)
  }
  if (step === 'last') {
    for (let i = count - 1; i >= 0; i -= 1) {
      if (!options[i].disabled) {
        return i
      }
    }
    return -1
  }
  for (let offset = 1; offset <= count; offset += 1) {
    const candidate = (startIndex + step * offset + count) % count
    if (!options[candidate].disabled) {
      return candidate
    }
  }
  return -1
}

export function SettingsSegmentedControl<T extends string | number>({
  value,
  onChange,
  options,
  ariaLabel,
  ariaLabelledBy,
  ariaDescribedBy,
  size = 'md',
  equalWidth = false,
  wrap = false,
  overlayTooltip = false,
  disabled = false,
  arrowKeys = 'pick'
}: SettingsSegmentedControlProps<T>): React.JSX.Element {
  const buttonRefs = useRef<(HTMLButtonElement | null)[]>([])
  // With `focus` arrows, Tab leaves from the segment they reached; coming back starts at the picked one.
  const [focusedIndex, setFocusedIndex] = useState<number | null>(null)
  const activeIndex = options.findIndex((opt) => opt.value === value && !opt.disabled)
  const firstEnabledIndex = options.findIndex((opt) => !opt.disabled)
  const tabStopIndex = focusedIndex ?? (activeIndex !== -1 ? activeIndex : firstEnabledIndex)

  const moveSelection = (startIndex: number, step: 1 | -1 | 'first' | 'last'): void => {
    const nextIndex = disabled ? -1 : findNextEnabledIndex(options, startIndex, step)
    if (nextIndex !== -1) {
      if (arrowKeys === 'pick' && options[nextIndex].value !== value) {
        onChange(options[nextIndex].value)
      }
      buttonRefs.current[nextIndex]?.focus()
    }
  }

  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      aria-describedby={ariaDescribedBy}
      className={cn(
        'inline-flex items-center rounded-lg bg-settings-control p-0.5',
        size === 'icon' && 'gap-0.5',
        equalWidth && 'w-full',
        wrap && 'flex-wrap'
      )}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          setFocusedIndex(null)
        }
      }}
    >
      {options.map((opt, index) => {
        const active = opt.value === value
        // Keep unavailable options with explanatory tooltips reachable by Tab while enabled radios rove on arrows.
        const tabIndex = index === tabStopIndex || (opt.disabled && opt.tooltip != null) ? 0 : -1
        const button = (
          <button
            key={String(opt.value)}
            ref={(el) => {
              buttonRefs.current[index] = el
            }}
            type="button"
            role="radio"
            aria-checked={active}
            data-settings-segment-active={active ? 'true' : undefined}
            aria-label={opt.ariaLabel}
            disabled={disabled}
            tabIndex={tabIndex}
            // Keep unavailable options focusable for explanatory tooltips; the click guard enforces aria-disabled.
            aria-disabled={opt.disabled}
            onClick={() => {
              if (!opt.disabled) {
                onChange(opt.value)
              }
            }}
            onFocus={() => {
              if (arrowKeys === 'focus') {
                setFocusedIndex(index)
              }
            }}
            onKeyDown={(event) => {
              if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
                event.preventDefault()
                moveSelection(index, 1)
              } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
                event.preventDefault()
                moveSelection(index, -1)
              } else if (event.key === 'Home') {
                event.preventDefault()
                moveSelection(index, 'first')
              } else if (event.key === 'End') {
                event.preventDefault()
                moveSelection(index, 'last')
              }
            }}
            className={cn(
              'rounded-[6px] text-center outline-none transition-[color,background-color,box-shadow] focus-visible:ring-[3px] focus-visible:ring-ring/50',
              size === 'icon'
                ? 'grid h-[26px] w-7 place-items-center'
                : size === 'sm'
                  ? 'px-2.5 py-0.5 text-xs'
                  : 'px-3 py-1 text-settings-detail',
              equalWidth && 'flex-1',
              active
                ? 'bg-settings-segment-active font-medium text-foreground'
                : opt.disabled
                  ? 'cursor-not-allowed text-muted-foreground/50'
                  : 'text-muted-foreground',
              disabled
                ? cn('cursor-not-allowed', active && 'text-muted-foreground')
                : !active && !opt.disabled && 'hover:text-foreground'
            )}
          >
            {typeof opt.label === 'string' || typeof opt.label === 'number' ? (
              <WeightStableLabel block weight={500}>
                {opt.label}
              </WeightStableLabel>
            ) : (
              opt.label
            )}
          </button>
        )
        if (opt.tooltip == null) {
          return button
        }
        return (
          <Tooltip key={String(opt.value)}>
            <TooltipTrigger asChild>{button}</TooltipTrigger>
            <TooltipContent
              side="top"
              sideOffset={4}
              style={overlayTooltip ? { zIndex: 110 } : undefined}
            >
              {opt.tooltip}
            </TooltipContent>
          </Tooltip>
        )
      })}
    </div>
  )
}
