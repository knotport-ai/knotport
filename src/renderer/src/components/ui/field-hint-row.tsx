import * as React from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'

const HINT_CLASS = 'col-start-1 row-start-1 min-w-0 select-text'

/**
 * The line under a field. Its description, warning and error share one cell that is always at least
 * `lines` tall, so an error replaces the hint without moving the rows below. A message too long for the
 * lines is cut there with a Show more button after it, for touch and keyboards as well as the mouse;
 * screen readers get all of it either way.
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
  // Blocks and controls can't stand inside a paragraph.
  const Description = typeof description === 'string' ? 'p' : 'div'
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
        <Description
          aria-hidden={message ? true : undefined}
          inert={Boolean(message)}
          className={cn(HINT_CLASS, 'text-muted-foreground', message && 'invisible')}
        >
          {description}
        </Description>
      ) : null}
      {message ? <HintMessage key={message} message={message} isError={Boolean(error)} /> : null}
    </div>
  )
}

function HintMessage({
  message,
  isError
}: {
  message: string
  isError: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = React.useState(false)
  const [cut, setCut] = React.useState(false)
  const text = React.useRef<HTMLParagraphElement>(null)
  const id = React.useId()
  // Measured again as the row's width changes, so a cut never goes without its button.
  React.useLayoutEffect(() => {
    const node = text.current
    if (!node || open) {
      return
    }
    const measure = (): void => setCut(node.scrollHeight > node.clientHeight + 1)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [open])
  return (
    <div
      className={cn(
        HINT_CLASS,
        // The button ends the last line, so a cut message is no taller than one that fits.
        open ? 'block' : 'flex items-end gap-1.5',
        isError ? 'text-destructive' : 'text-status-warning-text'
      )}
    >
      <p
        ref={text}
        id={id}
        role={isError ? 'alert' : undefined}
        className={cn('min-w-0 [overflow-wrap:anywhere]', !open && 'line-clamp-(--hint-lines)')}
      >
        {message}
      </p>
      {cut || open ? (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen(!open)}
          className="shrink-0 rounded-[3px] font-medium whitespace-nowrap underline decoration-current/50 underline-offset-2 outline-none hover:decoration-current focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring"
        >
          {open
            ? t('auto.components.skills.description.showLess', 'Show less')
            : t('auto.components.skills.description.showMore', 'Show more')}
        </button>
      ) : null}
    </div>
  )
}
