import type React from 'react'
import type { LineIconVariant } from './motion-line-icons'

export type KnotportNetworkIconProps = Omit<React.SVGProps<SVGSVGElement>, 'strokeWidth'> & {
  size?: number | string
  strokeWidth?: number | string
  /** Accepted for LucideProps compatibility; omitted from the rendered <svg>. */
  absoluteStrokeWidth?: boolean
  variant?: LineIconVariant
}

/** Six-fold Chiral Crystal Lattice converging on a central Knot core (24x24, 1.75 stroke). */
export function KnotportNetworkIcon({
  size,
  strokeWidth = 1.75,
  absoluteStrokeWidth: _absoluteStrokeWidth,
  variant = 'outline',
  className,
  width,
  height,
  ...props
}: KnotportNetworkIconProps): React.JSX.Element {
  return (
    <svg
      viewBox="0 0 24 24"
      width={width ?? size}
      height={height ?? size}
      fill={variant === 'solid-tint' ? 'currentColor' : 'none'}
      fillOpacity={variant === 'solid-tint' ? 0.2 : undefined}
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      data-knotport-network-icon=""
      className={className}
      {...props}
    >
      <polygon points="12 3 19.8 7.5 19.8 16.5 12 21 4.2 16.5 4.2 7.5" />
      <circle cx="12" cy="12" r="2.2" />
      <path d="M12 3v6.8" />
      <path d="M12 14.2V21" />
      <path d="M4.2 7.5 10.1 10.9" />
      <path d="M19.8 7.5 13.9 10.9" />
      <path d="M4.2 16.5 10.1 13.1" />
      <path d="M19.8 16.5 13.9 13.1" />
    </svg>
  )
}
