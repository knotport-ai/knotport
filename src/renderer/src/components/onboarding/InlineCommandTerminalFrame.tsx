import type React from 'react'
import { Loader2 } from 'lucide-react'
import { cn } from '@/lib/class-names'

/**
 * The box of a setup terminal inside a page: its instructions over a surface of fixed height. The
 * terminal and the placeholder shown while its code loads share it, so one replaces the other in place.
 */
export function InlineCommandTerminalFrame({
  description,
  descriptionPaddingClassName = 'px-4 py-3',
  terminalHeightPx = 280,
  surfaceProps,
  children,
  ...props
}: React.ComponentProps<'section'> & {
  description?: string
  descriptionPaddingClassName?: string
  terminalHeightPx?: number
  surfaceProps?: Pick<React.ComponentProps<'div'>, 'onKeyDownCapture' | 'onPointerDownCapture'>
}): React.JSX.Element {
  return (
    <section className="min-h-0 overflow-hidden rounded-xl bg-surface-inner" {...props}>
      {description ? (
        <div className={cn('border-b border-border', descriptionPaddingClassName)}>
          <p className="text-xs leading-relaxed text-muted-foreground">{description}</p>
        </div>
      ) : null}
      <div
        className="relative min-h-0 bg-background"
        style={{ height: terminalHeightPx }}
        {...surfaceProps}
      >
        {children}
      </div>
    </section>
  )
}

/** A quiet line in the middle of the terminal's surface while it starts. */
export function InlineCommandTerminalStatus({
  children
}: {
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div
      role="status"
      className="flex h-full items-center justify-center gap-2 text-xs text-muted-foreground"
    >
      <Loader2 aria-hidden className="size-4 animate-spin motion-reduce:animate-none" />
      {children}
    </div>
  )
}
