import * as React from 'react'
import { useComposedRefs } from 'radix-ui/internal'
import * as Slot from 'radix-ui/slot'
import { onLabelsWhole } from './smart-truncate-fit'
import { Tooltip, TooltipTrigger } from './tooltip'

// Only focus the arming dropped: a later remount must not pull focus from where the user moved it.
function focusOnMount(node: HTMLElement | null): void {
  if (node && (document.activeElement === null || document.activeElement === document.body)) {
    node.focus()
  }
}

/**
 * Radix hands its trigger handlers to this as props. Calling one here acts on this tooltip alone: a
 * second DOM event would reach the handlers of everything inside and around the trigger as well.
 */
function ArmedTrigger({
  when,
  takeMissedMove,
  ref,
  onPointerMove,
  onPointerLeave,
  children,
  ...props
}: Omit<React.ComponentProps<typeof Slot.Root>, 'onPointerLeave'> & {
  when: ((trigger: HTMLElement) => boolean) | undefined
  takeMissedMove: (event: React.PointerEvent<HTMLElement>) => boolean
  onPointerLeave?: () => void
}): React.JSX.Element {
  const [trigger, setTrigger] = React.useState<HTMLElement | null>(null)
  const triggerRef = useComposedRefs(ref, setTrigger)
  // Radix's own leave drops a pending open and closes an open one, and only the second tells the
  // provider. Closing it any other way leaves the provider thinking a tooltip is still open.
  const closeOnceRefused = React.useEffectEvent(() => {
    if (when && trigger && !when(trigger)) {
      onPointerLeave?.()
    }
  })
  // New text changes the answer without resizing the trigger.
  React.useLayoutEffect(() => closeOnceRefused())
  const canRefuse = when !== undefined
  React.useEffect(() => {
    if (!canRefuse || !trigger || typeof ResizeObserver === 'undefined') {
      return undefined
    }
    const observer = new ResizeObserver(() => closeOnceRefused())
    observer.observe(trigger)
    // A shortened label is fitted to new text after React is done with it, in a box of the same size.
    const stopListening = onLabelsWhole(() => closeOnceRefused())
    return () => {
      observer.disconnect()
      stopListening()
    }
  }, [canRefuse, trigger])
  return (
    <Slot.Root
      {...props}
      ref={triggerRef}
      onPointerOver={(event) => {
        if (takeMissedMove(event)) {
          onPointerMove?.(event)
        }
      }}
      onPointerMove={onPointerMove}
      onPointerLeave={onPointerLeave}
    >
      {children}
    </Slot.Root>
  )
}

/**
 * A tooltip whose Radix parts mount on the trigger's first hover or focus: a long list of rows, each
 * holding a closed tooltip, mounted more for the tooltips than for the rows. Arming mounts the trigger
 * again, so one that had the focus takes it back, and one under a resting pointer still opens.
 */
export function LazyTooltip({
  delayDuration,
  when,
  content,
  children
}: {
  delayDuration?: number
  /** Asked on every hover and focus, and again as the trigger changes; a no keeps or gets it shut. */
  when?: (trigger: HTMLElement) => boolean
  /** A `TooltipContent`. */
  content: React.ReactNode
  children: React.ReactElement
}): React.JSX.Element {
  const [armedBy, setArmedBy] = React.useState<'pointer' | 'focus' | null>(null)
  // The pointer whose hover arms this, and where it last moved before the trigger mounts again.
  const arming = React.useRef<{ pointerId: number; movedTo?: { x: number; y: number } } | null>(
    null
  )

  if (armedBy === null) {
    const arm = (trigger: HTMLElement): boolean => {
      if (when && !when(trigger)) {
        return false
      }
      setArmedBy(trigger.contains(document.activeElement) ? 'focus' : 'pointer')
      return true
    }
    const forgetPointer = (): void => {
      arming.current = null
    }
    return (
      <Slot.Root
        onPointerEnter={({ currentTarget, pointerId }) => {
          arming.current = arm(currentTarget) ? { pointerId } : null
        }}
        onPointerMove={({ pointerId, clientX: x, clientY: y }) => {
          if (arming.current?.pointerId === pointerId) {
            arming.current.movedTo = { x, y }
          }
        }}
        onPointerLeave={forgetPointer}
        onPointerCancel={forgetPointer}
        onFocus={({ currentTarget }) => {
          arm(currentTarget)
        }}
      >
        {children}
      </Slot.Root>
    )
  }

  // Radix skips a prevented event. Refusing in onOpenChange instead would leave its provider thinking a
  // tooltip is open, and every later one would skip the delay.
  const refuse = (event: React.SyntheticEvent<HTMLElement>): void => {
    if (when && !when(event.currentTarget)) {
      event.preventDefault()
    }
  }
  // Radix opens on a move, and the one that armed this went to the node it replaced. A pointer that has
  // come to rest sends the new node only an over, from the same spot. One that scrolling brought here
  // never moved, and one that left in between comes back from elsewhere, so neither counts.
  const takeMissedMove = ({
    pointerId,
    clientX,
    clientY
  }: React.PointerEvent<HTMLElement>): boolean => {
    const missed = arming.current
    arming.current = null
    return (
      missed?.pointerId === pointerId &&
      missed.movedTo?.x === clientX &&
      missed.movedTo.y === clientY
    )
  }
  return (
    <Tooltip delayDuration={delayDuration}>
      <TooltipTrigger
        asChild
        ref={armedBy === 'focus' ? focusOnMount : undefined}
        onPointerMove={refuse}
        onFocus={refuse}
      >
        <ArmedTrigger when={when} takeMissedMove={takeMissedMove}>
          {children}
        </ArmedTrigger>
      </TooltipTrigger>
      {content}
    </Tooltip>
  )
}
