import * as React from 'react'
import { cn } from '@/lib/class-names'

const LAYER_ALIGN = {
  start: 'justify-items-start',
  center: 'justify-items-center',
  end: 'justify-items-end'
}

/**
 * One label out of a fixed set (Copy or Copied, Connected or Checking…). Every option is laid out in the
 * same grid cell and only the active one shows, so the slot is as wide and as tall as the largest in
 * whichever language is on. It announces nothing itself; keep the caller's live region for that.
 */
export function SwapLabel<State extends string>({
  active,
  options,
  align = 'start',
  className,
  ...props
}: Omit<React.ComponentProps<'span'>, 'children'> & {
  active: NoInfer<State>
  options: Readonly<Record<State, React.ReactNode>>
  align?: keyof typeof LAYER_ALIGN
}): React.JSX.Element {
  return (
    <span
      data-slot="swap-label"
      className={cn('inline-grid', LAYER_ALIGN[align], className)}
      {...props}
    >
      {Object.entries<React.ReactNode>(options).map(([state, option]) => {
        const shown = state === active
        return (
          <span
            key={state}
            data-swap-state={state}
            aria-hidden={shown ? undefined : true}
            inert={!shown}
            className={cn(
              // A badge is a block here, or the line it would stand on pushes it below its row's centre.
              'col-start-1 row-start-1 min-w-0 *:data-[slot=status-badge]:flex',
              !shown && 'invisible'
            )}
          >
            {option}
          </span>
        )
      })}
    </span>
  )
}

/** A control that comes and goes but keeps its place: hidden, it takes no focus, clicks or announcement. */
export function SwapSlot({
  present,
  className,
  children,
  ...props
}: React.ComponentProps<'span'> & { present: boolean }): React.JSX.Element {
  return (
    <span
      data-slot="swap-slot"
      aria-hidden={present ? undefined : true}
      inert={!present}
      className={cn('inline-flex', className, !present && 'invisible')}
      {...props}
    >
      {children}
    </span>
  )
}
