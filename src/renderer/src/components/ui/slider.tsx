import * as React from 'react'
import * as SliderPrimitive from 'radix-ui/slider'

import { cn } from '@/lib/class-names'

type SliderProps = React.ComponentProps<typeof SliderPrimitive.Root> & {
  thumbLabels?: readonly string[]
  thumbValueLabels?: readonly string[]
  tone?: 'default' | 'accent'
  /** Shows a value that can no longer change: no thumb, and a softer fill instead of a faded one. */
  settled?: boolean
}

function Slider({
  className,
  value,
  defaultValue,
  thumbLabels,
  thumbValueLabels,
  tone = 'default',
  settled = false,
  ...props
}: SliderProps): React.ReactElement {
  const thumbCount = Math.max((value ?? defaultValue)?.length ?? 1, 1)

  return (
    <SliderPrimitive.Root
      data-slot="slider"
      className={cn(
        'relative flex w-full touch-none select-none items-center',
        !settled && 'data-[disabled]:opacity-50',
        className
      )}
      value={value}
      defaultValue={defaultValue}
      {...props}
      disabled={settled || props.disabled}
    >
      <SliderPrimitive.Track
        data-slot="slider-track"
        className={cn(
          'relative h-1.5 w-full grow overflow-hidden rounded-full bg-primary/20',
          tone === 'accent' && 'bg-foreground/10'
        )}
      >
        <SliderPrimitive.Range
          data-slot="slider-range"
          className={cn(
            'absolute h-full bg-primary',
            tone === 'accent' && 'bg-theme-accent-fill',
            settled && 'rounded-full bg-theme-accent-fill/60'
          )}
        />
      </SliderPrimitive.Track>
      {Array.from({ length: thumbCount }, (_, index) => (
        <SliderPrimitive.Thumb
          key={index}
          data-slot="slider-thumb"
          aria-label={thumbLabels?.[index]}
          aria-valuetext={thumbValueLabels?.[index]}
          className={cn(
            'block size-4 rounded-full border border-primary/40 bg-background shadow-sm',
            'transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            'disabled:pointer-events-none disabled:opacity-50',
            tone === 'accent' && 'bg-brand-mark',
            settled && 'invisible'
          )}
        />
      ))}
    </SliderPrimitive.Root>
  )
}

export { Slider }
