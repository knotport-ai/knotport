import { cn } from '@/lib/class-names'
import {
  BOT_ITEM_GLYPHS,
  BOT_ITEM_GLYPH_DASH,
  BOT_ITEM_GLYPH_RING,
  BOT_ITEM_GLYPH_VIEW_BOX,
  botItemGlyphStrokeWidth,
  type BotItemStatusGlyphKind
} from '../../../../../shared/bots/bot-item-status-glyphs'

const SIZES = {
  compact: { pixels: 9, className: 'size-[9px]' },
  sidebar: { pixels: 12, className: 'size-3' },
  row: { pixels: 14, className: 'size-3.5' },
  menu: { pixels: 16, className: 'size-4' }
} as const

// Center on the hand's painted bounds and match the neighboring rings' optical height.
const HAND_VIEW_BOX = '-0.22 -0.3 14.8 14.8'

export function BotItemStatusGlyph({
  status,
  size = 'row',
  neutral = false,
  inheritColor = false,
  label,
  className
}: {
  status: BotItemStatusGlyphKind
  size?: keyof typeof SIZES
  neutral?: boolean
  /** Take the surrounding text color, for menus and badges that set their own tone. */
  inheritColor?: boolean
  /** Name and native hover tooltip when the outline is the only status indicator. */
  label?: string
  className?: string
}): React.JSX.Element {
  const { ring, paths, color } = BOT_ITEM_GLYPHS[status]
  const { light, dark } = neutral ? BOT_ITEM_GLYPHS.planned.color : color
  return (
    <svg
      aria-hidden={label ? undefined : true}
      aria-label={label}
      role={label ? 'img' : undefined}
      data-bot-item-status={status}
      className={cn(SIZES[size].className, 'shrink-0', className)}
      style={inheritColor ? undefined : { color: `light-dark(${light}, ${dark})` }}
      viewBox={status === 'needs_you' ? HAND_VIEW_BOX : BOT_ITEM_GLYPH_VIEW_BOX}
      fill="none"
      stroke="currentColor"
      strokeWidth={botItemGlyphStrokeWidth(SIZES[size].pixels)}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {label ? <title>{label}</title> : null}
      {ring ? (
        <circle
          {...BOT_ITEM_GLYPH_RING}
          strokeDasharray={ring === 'dashed' ? BOT_ITEM_GLYPH_DASH : undefined}
          strokeLinecap={ring === 'dashed' ? 'butt' : undefined}
        />
      ) : null}
      {paths?.map((path) => (
        <path key={path} d={path} />
      ))}
    </svg>
  )
}
