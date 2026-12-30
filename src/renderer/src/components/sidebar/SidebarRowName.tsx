import React from 'react'
import { FadeText } from '@/components/ui/fade-text'

/**
 * A label in a sidebar row. While it is too long to fit, it fades out at its end and shows whole on
 * hover. `withTooltip={false}` where the row's own card or tooltip already says it.
 */
export function SidebarRowName({
  withTooltip = true,
  ...props
}: Omit<
  React.ComponentProps<typeof FadeText>,
  'fadeWidth' | 'tooltipSide' | 'focusRing'
>): React.JSX.Element {
  return (
    <FadeText
      {...props}
      fadeWidth={28}
      withTooltip={withTooltip}
      tooltipSide="right"
      focusRing="sidebar"
    />
  )
}
