import { forwardRef, useId } from 'react'
import type { LucideProps } from 'lucide-react'

export const CopilotBotIcon = forwardRef<SVGSVGElement, LucideProps>(function CopilotBotIcon(
  { size = 24, ...props },
  ref
) {
  const maskId = useId()
  return (
    <svg
      ref={ref}
      width={size}
      height={size}
      aria-hidden
      {...props}
      viewBox="0 0 24 24"
      fill="currentColor"
    >
      <mask id={maskId}>
        <rect width="24" height="24" className="fill-white" />
        <g data-copilot-eyes="" className="fill-black">
          <circle cx="8.6" cy="12.3" r="2.2" />
          <circle cx="15.4" cy="12.3" r="2.2" />
        </g>
      </mask>
      <ellipse cx="12" cy="12.2" rx="9.3" ry="8.3" mask={`url(#${maskId})`} />
    </svg>
  )
})
