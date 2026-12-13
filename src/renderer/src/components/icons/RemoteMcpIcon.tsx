import type { SVGProps } from 'react'

// Model Context Protocol (MCP) mark in monochrome linework.
export function RemoteMcpIcon(props: SVGProps<SVGSVGElement>): React.JSX.Element {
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
      <path d="M3.5 14.5 11 7a3.2 3.2 0 1 1 4.5 4.5L9.5 17.5" />
      <path d="M8.5 19.5 16 12a3.2 3.2 0 1 1 4.5 4.5L15 22" />
      <path d="M13 5l-6.5 6.5a3.2 3.2 0 0 0 0 4.5l1.5 1.5" />
    </svg>
  )
}
