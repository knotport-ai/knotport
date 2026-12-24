import type { ComponentProps } from 'react'
import { useTabPaneSurface } from '@/components/tab-group/panel/use-tab-pane-surface'
import type { Tab } from '../../../../shared/workspace-layout/tab-groups/tab-types'

/** The floating panel's title bar and tab strip; its selected tab takes the color of the pane below it. */
export function FloatingTerminalStripBand({
  activeTab,
  ...props
}: ComponentProps<'div'> & { activeTab: Tab | null | undefined }): React.JSX.Element {
  return (
    <div
      data-tab-strip-band="card"
      className="flex h-9 shrink-0 cursor-grab items-center [--tab-strip-height:36px] active:cursor-grabbing"
      data-floating-terminal-shortcut-surface
      style={useTabPaneSurface(activeTab)}
      {...props}
    />
  )
}
