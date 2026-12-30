import * as React from 'react'
import { cn } from '@/lib/class-names'

/** The text of plain string and number children, or undefined when there is any element among them. */
function plainText(children: React.ReactNode): string | undefined {
  const parts = React.Children.toArray(children)
  return parts.length > 0 &&
    parts.every((part) => typeof part === 'string' || typeof part === 'number')
    ? parts.join('')
    : undefined
}

/**
 * Text that turns bolder when selected or unread, in a box already as wide as its boldest weight, so
 * neither the text nor its neighbours move. The visible weight still comes from the parent's classes.
 */
export function WeightStableLabel({
  children,
  text,
  weight = 600,
  block = false,
  lines,
  truncate = false,
  className,
  style,
  ...props
}: Omit<React.ComponentProps<'span'>, 'children'> & {
  children: React.ReactNode
  /** The words to reserve for, when `children` holds more than plain text (such as a highlighted match). */
  text?: string
  /** The boldest weight the label takes. */
  weight?: 500 | 600 | 700
  /** For a label that may wrap: also reserves the lines its boldest weight needs. */
  block?: boolean
  /** With `block`: the most lines it takes, the last one ending in an ellipsis. */
  lines?: 2
  /** One line, cut with an ellipsis where the row is too narrow. */
  truncate?: boolean
}): React.JSX.Element {
  const labelStyle: React.CSSProperties & Record<'--weight-reserve', number> = {
    '--weight-reserve': weight,
    ...style
  }
  return (
    <span
      data-slot="weight-stable-label"
      data-label={text ?? plainText(children)}
      className={cn(
        block ? 'weight-reserve-block' : 'weight-reserve',
        lines === 2 && 'after:line-clamp-2',
        truncate && 'whitespace-nowrap after:overflow-hidden',
        className
      )}
      style={labelStyle}
      {...props}
    >
      <span className={cn('min-w-0', lines === 2 && 'line-clamp-2', truncate && 'truncate')}>
        {children}
      </span>
    </span>
  )
}

/**
 * Wraps each run of text among mixed children (an icon, a name, a count) in a WeightStableLabel. A run
 * stays one label, so a flex parent's gap falls where it did before.
 */
export function withWeightStableText(
  children: React.ReactNode,
  weight: 500 | 600 | 700
): React.ReactNode {
  const parts: React.ReactNode[] = []
  let run = ''
  const endRun = (): void => {
    if (run) {
      parts.push(
        <WeightStableLabel key={`text-${parts.length}`} weight={weight}>
          {run}
        </WeightStableLabel>
      )
      run = ''
    }
  }
  for (const part of React.Children.toArray(children)) {
    if (typeof part === 'string' || typeof part === 'number') {
      run += part
    } else {
      endRun()
      parts.push(part)
    }
  }
  endRun()
  return parts
}
