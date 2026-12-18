// The unread count on a sidebar picture's top-right corner, cut out of the picture so the row's own
// background rings it, whatever the row's hover or selection paints.
import type React from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { unreadMessageLabel } from '../../../../shared/notifications/unread-messages'

export const AVATAR_UNREAD_BADGE_HEIGHT = 14
/** The ring of row background cut around the badge. */
const RING = 2
/** The badge's centre sits this far inside the picture's top-right corner. */
const CORNER_INSET = 3
/** The gap between a picture and its row's text, which the badge and its ring may reach into. */
const PICTURE_GAP = 8
/** Fixed widths by digit count, so 1, 12 and 99+ each centre crisply. */
const WIDTHS_BY_LENGTH = [14, 20, 26]

export type AvatarUnreadBadgeGeometry = {
  text: string
  width: number
  /** The badge's centre, measured in from the picture's right edge. */
  centerFromRight: number
}

/** Where the badge for `count` sits on a picture; null when there is nothing unread. */
export function avatarUnreadBadgeGeometry(count: number): AvatarUnreadBadgeGeometry | null {
  const text = unreadMessageLabel(count)
  if (!text) {
    return null
  }
  const width = WIDTHS_BY_LENGTH[Math.min(text.length, WIDTHS_BY_LENGTH.length) - 1]!
  // A wide badge slides inward, so badge and ring stay within the picture's gap to the text.
  const centerFromRight = Math.max(CORNER_INSET, width / 2 - (PICTURE_GAP - RING))
  return { text, width, centerFromRight }
}

/** The mask that cuts the badge and its ring from a picture `size` px square. Pair it with the badge. */
export function avatarUnreadBadgeCutout(
  count: number,
  size: number
): React.CSSProperties | undefined {
  const geometry = avatarUnreadBadgeGeometry(count)
  if (!geometry) {
    return undefined
  }
  const width = geometry.width + RING * 2
  const height = AVATAR_UNREAD_BADGE_HEIGHT + RING * 2
  const radius = height / 2
  const x = size - geometry.centerFromRight - width / 2
  const y = CORNER_INSET - radius
  const straight = width - 2 * radius
  const hole =
    `M${x + radius} ${y}h${straight}a${radius} ${radius} 0 0 1 ${radius} ${radius}` +
    `a${radius} ${radius} 0 0 1 ${-radius} ${radius}h${-straight}` +
    `a${radius} ${radius} 0 0 1 ${-radius} ${-radius}a${radius} ${radius} 0 0 1 ${radius} ${-radius}Z`
  const svg =
    `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${size} ${size}'>` +
    `<path fill-rule='evenodd' d='M0 0H${size}V${size}H0Z${hole}'/></svg>`
  return {
    maskImage: `url("data:image/svg+xml,${encodeURIComponent(svg)}")`,
    maskSize: '100% 100%',
    maskRepeat: 'no-repeat'
  }
}

/** Layers cutouts on one picture: each keeps its own hole, so a status badge's corner and the unread
 *  badge's corner stay cleanly separate. */
export function combineCutouts(
  ...cutouts: (React.CSSProperties | undefined)[]
): React.CSSProperties | undefined {
  const present = cutouts.filter((cutout) => cutout !== undefined)
  if (present.length === 0) {
    return undefined
  }
  const layers = present.map((cutout) => cutout.maskImage).filter((layer) => layer !== undefined)
  const merged: React.CSSProperties = Object.assign({}, ...present)
  if (layers.length > 1) {
    merged.maskImage = layers.join(', ')
    merged.maskComposite = 'intersect'
    merged.maskSize = '100% 100%'
    merged.maskRepeat = 'no-repeat'
  }
  return merged
}

/** The badge itself, on a `relative` picture wrapper that also carries `avatarUnreadBadgeCutout`.
 *  Its text caps at 99+; its label says the whole count. */
export function AvatarUnreadBadge({
  count,
  className
}: {
  count: number
  className?: string
}): React.JSX.Element | null {
  const t = useTranslate()
  const geometry = avatarUnreadBadgeGeometry(count)
  if (!geometry) {
    return null
  }
  return (
    <span
      role="img"
      data-avatar-unread-badge={geometry.text}
      aria-label={
        count === 1
          ? t('people.chat.unreadOne', '1 unread message')
          : t('people.chat.unreadMany', '{{count}} unread messages', { count })
      }
      className={cn(
        'pointer-events-none absolute flex items-center justify-center rounded-full bg-unread-badge text-[10px] leading-none font-bold text-unread-badge-foreground tabular-nums',
        className
      )}
      style={{
        top: CORNER_INSET - AVATAR_UNREAD_BADGE_HEIGHT / 2,
        right: geometry.centerFromRight - geometry.width / 2,
        width: geometry.width,
        height: AVATAR_UNREAD_BADGE_HEIGHT
      }}
    >
      {geometry.text}
    </span>
  )
}

/** A 1px ring cut around the 5px dot on a 12px glyph's top-right corner. */
export const GLYPH_UNREAD_DOT_CUTOUT: React.CSSProperties = {
  maskImage: 'radial-gradient(circle at calc(100% - 1.5px) 1.5px, transparent 3.5px, #000 4px)'
}

/** The dot for a row too small for a count, such as a bot's chat; the row's title says "Unread". */
export function GlyphUnreadDot(): React.JSX.Element {
  return (
    <span
      aria-hidden
      data-glyph-unread-dot=""
      className="absolute -top-px -right-px size-[5px] rounded-full bg-unread-badge"
    />
  )
}
