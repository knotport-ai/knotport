// The one faint surface a card of proposals lies on. It draws no border, and reaches past the column by
// its own padding, so every line on it, and its first button, starts on the edge of the chat's text.
import { cn } from '@/lib/class-names'
import { GOAL_CARD_HEADING_CLASS, GOAL_CARD_SCALE_CLASS } from '../native-chat-goal-card-type'

export function NativeChatGoalCardSurface({
  heading,
  aside,
  children
}: {
  heading: string
  aside?: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div
      role="group"
      aria-label={heading}
      data-goal-proposals=""
      className={cn(
        'mx-[calc(-1*var(--chat-card-bleed,0px))] min-w-0 rounded-xl bg-card px-[var(--chat-card-bleed,15px)] pt-2 pb-3 text-sm text-card-foreground',
        '[--card:color-mix(in_srgb,var(--chat-source-foreground)_2.5%,var(--chat-canvas))] dark:[--card:color-mix(in_srgb,var(--chat-source-foreground)_3%,var(--chat-canvas))]',
        // The light hover fill is made for white; on this grey it would hardly show.
        'not-dark:[--accent:color-mix(in_srgb,var(--chat-source-foreground)_7%,var(--chat-canvas))]',
        GOAL_CARD_SCALE_CLASS
      )}
    >
      <div className="flex min-h-6 min-w-0 flex-wrap items-center gap-x-2">
        <div className={cn(GOAL_CARD_HEADING_CLASS, 'min-w-0 flex-1 [overflow-wrap:anywhere]')}>
          {heading}
        </div>
        {aside ? <div className="shrink-0 text-xs text-muted-foreground">{aside}</div> : null}
      </div>
      {children}
    </div>
  )
}
