import { Children, isValidElement } from 'react'
import { cn } from '@/lib/class-names'
import { overlapCutoutMask } from '@/lib/overlap-cutout-mask'

const STACK_SIZE = 18
const STACK_STEP = 13
const STACK_GAP = 1.5

/** Marks in a row, each over the one before it. The overlap is cut out of the mark below, so the gap
 *  between them matches any row or hover background. */
export function NativeChatIconStack({
  children,
  className,
  markClassName,
  testId
}: {
  /** The marks, left to right; each needs a key. */
  children: React.ReactNode
  className?: string
  markClassName?: string
  testId?: string
}): React.JSX.Element {
  // `toArray` leaves out what draws nothing and gives every mark a key of its own.
  const marks = Children.toArray(children).filter((mark) => isValidElement(mark))
  const slots = marks.map((_, index) => ({ x: index * STACK_STEP, y: 0, size: STACK_SIZE }))
  return (
    <span
      className={cn('relative block shrink-0', className)}
      style={{ width: Math.max(0, marks.length - 1) * STACK_STEP + STACK_SIZE, height: STACK_SIZE }}
      data-testid={testId}
    >
      {marks.map((mark, index) => (
        <span
          key={mark.key}
          className={cn('absolute flex items-center justify-center rounded-full', markClassName)}
          style={{
            left: slots[index]!.x,
            top: 0,
            width: STACK_SIZE,
            height: STACK_SIZE,
            ...overlapCutoutMask(slots[index]!, slots.slice(index + 1), STACK_GAP)
          }}
        >
          {mark}
        </span>
      ))}
    </span>
  )
}
