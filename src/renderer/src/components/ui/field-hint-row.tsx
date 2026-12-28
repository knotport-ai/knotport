import * as React from 'react'
import { cn } from '@/lib/class-names'

const HINT_CLASS = 'col-start-1 row-start-1 min-w-0 select-text'

/**
 * The line under a field. Its description, warning and error share one cell that is always at least
 * `lines` tall, so an error replaces the hint without moving the rows below. A longer message is cut at
 * the reserved lines and keeps its full text in the tooltip and for screen readers.
 */
export function FieldHintRow({
  description,
  warning,
  error,
  lines = 1,
  className,
  style,
  ...props
}: Omit<React.ComponentProps<'div'>, 'children'> & {
  description?: React.ReactNode
  warning?: string
  error?: string
  lines?: number
}): React.JSX.Element {
  const message = error || warning
  const hintStyle: React.CSSProperties & Record<'--hint-lines', number> = {
    '--hint-lines': lines,
    ...style
  }
  return (
    <div
      data-slot="field-hint-row"
      className={cn('grid min-h-[calc(var(--hint-lines)*1lh)] text-xs', className)}
      style={hintStyle}
      {...props}
    >
      {description ? (
        <p
          aria-hidden={message ? true : undefined}
          inert={Boolean(message)}
          className={cn(HINT_CLASS, 'text-muted-foreground', message && 'invisible')}
        >
          {description}
        </p>
      ) : null}
      {message ? (
        <p
          role={error ? 'alert' : undefined}
          title={message}
          className={cn(
            HINT_CLASS,
            'line-clamp-(--hint-lines)',
            error ? 'text-destructive' : 'text-status-warning-text'
          )}
        >
          {message}
        </p>
      ) : null}
    </div>
  )
}
