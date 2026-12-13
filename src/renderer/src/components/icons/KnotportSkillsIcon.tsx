import type React from 'react'

export type KnotportSkillsIconProps = Omit<React.SVGProps<SVGSVGElement>, 'strokeWidth'> & {
  size?: number | string
  strokeWidth?: number | string
  /** Accepted for LucideProps compatibility; omitted from the rendered <svg>. */
  absoluteStrokeWidth?: boolean
}

/** Multi-shape capabilities mark for Skills (K5; 24x24, 1.75 stroke). */
export function KnotportSkillsIcon({
  size,
  strokeWidth = 1.75,
  absoluteStrokeWidth: _absoluteStrokeWidth,
  className,
  width,
  height,
  ...props
}: KnotportSkillsIconProps): React.JSX.Element {
  return (
    <svg
      viewBox="0 0 24 24"
      width={width ?? size}
      height={height ?? size}
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      data-icon="knotport-skills"
      className={className}
      {...props}
    >
      <path d="M8.5 4 13 11.5H4Z" />
      <circle cx="17" cy="8" r="3.25" />
      <rect x="5" y="14.5" width="6.5" height="6.5" rx="1.4" />
      <path d="m14.5 15 5 5" />
      <path d="m19.5 15-5 5" />
    </svg>
  )
}
