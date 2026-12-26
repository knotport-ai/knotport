import { cn } from '@/lib/class-names'

/**
 * Reserves a bot-drawn figure's footprint while its rows are still arriving over a live stream
 * so the block never flashes "No data" or jumps in height before data lands.
 */
export function KpUiArrivingPlaceholder({
  kind,
  title,
  heightClass = 'min-h-36',
  heightPx,
  asFigure = false,
  className
}: {
  kind: 'Chart' | 'Plot' | 'Flow' | 'Matrix' | 'Timeline'
  title?: string | null
  heightClass?: string
  heightPx?: number
  asFigure?: boolean
  className?: string
}): React.JSX.Element {
  const spacer =
    heightPx !== undefined ? (
      <div style={{ height: heightPx }} aria-hidden="true" />
    ) : (
      <div className={cn('w-full', heightClass)} aria-hidden="true" />
    )

  if (asFigure) {
    return (
      <figure
        data-kp-ui={kind}
        data-kp-ui-arriving=""
        className={cn(
          'm-0 flex min-w-0 grow flex-col gap-2.5 rounded-xl bg-foreground/4 p-3.5',
          className
        )}
      >
        {title ? (
          <figcaption className="font-medium text-chat-foreground [overflow-wrap:anywhere]">
            {title}
          </figcaption>
        ) : null}
        {spacer}
      </figure>
    )
  }

  return (
    <div
      data-kp-ui={kind}
      data-kp-ui-arriving=""
      className={cn('flex min-w-0 flex-col gap-1.5 rounded-xl bg-foreground/4 p-3.5', className)}
    >
      {title ? <div className="font-medium text-chat-foreground">{title}</div> : null}
      {spacer}
    </div>
  )
}
