import type React from 'react'
import { cn } from '@/lib/class-names'
import type { LineIconVariant } from '@/components/icons/motion-line-icons'
import { APP_RAIL_ICON_SIZE, APP_RAIL_ICON_STROKE_WIDTH } from './AppRailButton'

type RailIconComponent = React.ComponentType<{
  size?: number | string
  strokeWidth?: number | string
  variant?: LineIconVariant
  className?: string
}>

/** A rail glyph: grows a little under the pointer and fades to its tinted drawing while its button is selected. */
export function AppRailIcon({
  icon: Icon,
  selected = false
}: {
  icon: RailIconComponent
  selected?: boolean
}): React.JSX.Element {
  const drawing = { size: APP_RAIL_ICON_SIZE, strokeWidth: APP_RAIL_ICON_STROKE_WIDTH }
  return (
    <span
      data-app-rail-icon={selected ? 'selected' : ''}
      className="relative block size-5 motion-safe:transition-transform motion-safe:duration-(--dur-small) motion-safe:ease-(--ease-spring) motion-safe:group-hover/rail-item:scale-[1.08] motion-safe:group-active/rail-item:scale-[0.94]"
    >
      {/* Both drawings stay mounted, so the hover motion carries on through the fade. */}
      <Icon
        {...drawing}
        className={cn('block motion-safe:transition-opacity', selected && 'opacity-0')}
      />
      {/* The fill is see-through: Kubai's own is mixed with white, which hides the strokes of a white icon. */}
      <Icon
        {...drawing}
        variant="solid-tint"
        className={cn(
          'absolute inset-0 block [--kl-fill:color-mix(in_srgb,currentColor_20%,transparent)] motion-safe:transition-opacity',
          !selected && 'opacity-0'
        )}
      />
    </span>
  )
}
