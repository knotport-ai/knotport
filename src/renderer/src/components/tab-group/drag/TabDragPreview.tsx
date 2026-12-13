import { cn } from '@/lib/class-names'
import { getTabColorAttributes, normalizeTabColor } from '../../tab-bar/strip/tab-color-style'
import { resolveTabDragLeadingIconSpec, TabLeadingIcon } from '../../tab-bar/strip/TabLeadingIcon'
import type { TabDragItemData } from './tab-drag-data'

// Fill DragOverlay’s source-sized wrapper so the portal ghost stays aligned with the cursor outside its strip.
export default function TabDragPreview({ drag }: { drag: TabDragItemData }): React.JSX.Element {
  const hasColor = normalizeTabColor(drag.color) !== null
  const tabColorAttrs = getTabColorAttributes(drag.color)
  return (
    <div
      data-testid="tab-drag-preview"
      data-active="true"
      {...tabColorAttrs}
      className={cn(
        'pointer-events-none flex h-full w-full items-center rounded-md border px-2 text-xs text-foreground shadow-floating',
        hasColor ? 'border-transparent' : 'border-floating-border bg-popover'
      )}
    >
      <TabLeadingIcon spec={resolveTabDragLeadingIconSpec(drag)} isActive />
      <span className="truncate">{drag.label}</span>
    </div>
  )
}
