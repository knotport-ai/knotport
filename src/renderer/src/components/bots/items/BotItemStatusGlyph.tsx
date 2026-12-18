import { Hand } from 'lucide-react'
import { cn } from '@/lib/class-names'
import {
  BOT_ITEM_GLYPH_GEOMETRY,
  type BotItemStatusGlyphKind
} from '../../../../../shared/bots/bot-item-status-glyphs'

const COLORS: Record<BotItemStatusGlyphKind, string> = {
  planned: 'var(--muted-foreground)',
  working: 'var(--muted-foreground)',
  waiting:
    'light-dark(var(--color-slate-600), color-mix(in srgb, var(--color-slate-300) 65%, var(--muted-foreground)))',
  needs_you: 'var(--agent-question-text)',
  done: 'var(--status-success)',
  canceled: 'var(--muted-foreground)',
  snoozed: 'var(--muted-foreground)'
}

export function BotItemStatusGlyph({
  status,
  size = 'row',
  stale = false,
  neutral = false,
  className
}: {
  status: BotItemStatusGlyphKind
  size?: 'row' | 'menu'
  stale?: boolean
  neutral?: boolean
  className?: string
}): React.JSX.Element {
  const classes = cn(size === 'menu' ? 'size-3.5 shrink-0' : 'size-[11px] shrink-0', className)
  const style = { color: neutral || stale ? COLORS.planned : COLORS[status] }
  if (status === 'needs_you') {
    return <Hand aria-hidden className={classes} style={style} />
  }
  const { ring, paths } = BOT_ITEM_GLYPH_GEOMETRY[status]
  return (
    <svg
      aria-hidden
      className={classes}
      style={style}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.35}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {ring ? (
        <circle
          cx={12}
          cy={ring.cy ?? 12}
          r={ring.r}
          strokeOpacity={ring.faded ? 0.28 : undefined}
          strokeDasharray={ring.dashed ? '5.1 3.592' : undefined}
          strokeLinecap={ring.dashed ? 'butt' : undefined}
          transform={ring.dashed ? 'rotate(-105 12 12)' : undefined}
        />
      ) : null}
      {paths?.map((path) => (
        <path key={path} d={path} />
      ))}
    </svg>
  )
}
