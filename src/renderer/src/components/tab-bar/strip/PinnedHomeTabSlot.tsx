import React from 'react'
import { SortableContext } from '@dnd-kit/sortable'
import { TabStripTooltipProvider } from './TabStripTooltipProvider'

/** A bot's Home in its own slot left of the strip: outside its scroll, so it never moves or scrolls away. */
export function PinnedHomeTabSlot({
  sortableIds,
  withStrip,
  children
}: {
  sortableIds: string[]
  /** Other tabs share the bar. */
  withStrip: boolean
  children: React.ReactNode
}): React.JSX.Element {
  return (
    // Its own context: the windowed strip leaves Home out, and Home still takes drops after it.
    <SortableContext items={sortableIds}>
      <div
        data-pinned-home-slot=""
        // Read by the pane header: with side tabs beside it, Home adds a second 40px floor its action budget must keep.
        data-pinned-home-with-strip={withStrip ? '' : undefined}
        // Why: Home keeps a compact 116px basis (+ left inset) above its 114px label-hide threshold while the strip beside it shrinks and scrolls;
        // narrower, Home drops its label (hidden whole once it no longer fits) down to the usual 40px tab floor.
        // No overflow-hidden so the drop marker centered in the gap after Home is never clipped; sr-only keeps "Home" as the accessible name.
        className="@container/pinned-home group/tab-strip flex h-full min-h-0 min-w-10 shrink grow-0 basis-[calc(116px_+_var(--tab-strip-inset))] items-center pl-tab-strip-inset [&>[data-tab-strip-slot]]:w-full [&>[data-tab-strip-slot]]:max-w-none [&>[data-tab-strip-slot]]:min-w-0 @max-[114px]/pinned-home:[&_.tab-label]:sr-only"
      >
        <TabStripTooltipProvider>{children}</TabStripTooltipProvider>
      </div>
    </SortableContext>
  )
}
