import type React from 'react'

export type KnotportTasksIconProps = Omit<React.SVGProps<SVGSVGElement>, 'strokeWidth'> & {
  size?: number | string
  strokeWidth?: number | string
  /** Accepted for LucideProps compatibility; omitted from the rendered <svg>. */
  absoluteStrokeWidth?: boolean
}

/** Open check circle for Tasks (T5; 24x24, 1.75 stroke). */
export function KnotportTasksIcon({
  size,
  strokeWidth = 1.75,
  absoluteStrokeWidth: _absoluteStrokeWidth,
  className,
  width,
  height,
  ...props
}: KnotportTasksIconProps): React.JSX.Element {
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
      data-icon="knotport-tasks"
      className={className}
      {...props}
    >
      <path d="M12 3a9 9 0 1 0 9 9" />
      <path d="M21 5 12 14l-3-3" />
    </svg>
  )
}
