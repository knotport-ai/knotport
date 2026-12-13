import type { SVGProps } from 'react'

// Timneh personal memory node glyph (monochrome geometric lattice matching Knotport icons).
export function TimnehIcon(props: SVGProps<SVGSVGElement>): React.JSX.Element {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      <circle cx="12" cy="12" r="3" fill="currentColor" stroke="none" />
      <circle cx="12" cy="4.25" r="2" />
      <circle cx="18.7" cy="15.85" r="2" />
      <circle cx="5.3" cy="15.85" r="2" />
      <path d="M12 6.25V9" />
      <path d="M14.6 13.5l2.35 1.35" />
      <path d="M9.4 13.5l-2.35 1.35" />
      <path d="M7.15 16.9a7.75 7.75 0 0 0 9.7 0" />
      <path d="M4.6 13.9A7.75 7.75 0 0 1 10.1 4.9" />
      <path d="M19.4 13.9a7.75 7.75 0 0 0-5.5-9" />
    </svg>
  )
}
