import { forwardRef } from 'react'
import type { LucideProps } from 'lucide-react-native'
import Svg, { Path } from 'react-native-svg'

// Same 9.3 × 8.3 head and two 2.2-radius eye cutouts as the desktop Copilot icon.
export const CopilotBotIcon = forwardRef<Svg, LucideProps>(function CopilotBotIcon(
  { size = 24, ...props },
  ref
) {
  return (
    <Svg ref={ref} width={size} height={size} {...props} viewBox="0 0 24 24" fill="currentColor">
      <Path
        fillRule="evenodd"
        d="M2.7 12.2a9.3 8.3 0 1 0 18.6 0a9.3 8.3 0 1 0-18.6 0Z
           M6.4 12.3a2.2 2.2 0 1 0 4.4 0a2.2 2.2 0 1 0-4.4 0Z
           M13.2 12.3a2.2 2.2 0 1 0 4.4 0a2.2 2.2 0 1 0-4.4 0Z"
      />
    </Svg>
  )
})
