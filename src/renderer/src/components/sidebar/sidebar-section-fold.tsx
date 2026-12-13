import React from 'react'
import { ChevronDown } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { animateListFold } from '@/components/ui/list-fold-transition'

/** Triggers a sidebar section fold; CSS grid-template-rows handles the smooth transition. */
export function animateSidebarSectionFold(control: HTMLElement, toggle: () => void): void {
  if (control.dataset.sidebarSectionFold === 'bots') {
    animateListFold(
      control,
      toggle,
      '[data-sidebar-motion="sidebar-section"]',
      'data-section-fold-key'
    )
  } else {
    toggle()
  }
}

/** The fold arrow of a top-level sidebar section header; it lights up with the header's `peer` fold button. */
export function SidebarSectionFoldChevron({
  collapsed
}: {
  collapsed: boolean
}): React.JSX.Element {
  return (
    <span
      className={cn(
        'pointer-events-none flex size-5 shrink-0 items-center justify-center rounded-md text-muted-foreground/80 transition-[color,background-color,opacity] duration-150 peer-hover:bg-accent/50 peer-hover:text-foreground',
        // Why: an expanded section needs no fold hint at rest; collapsed keeps it so hidden content stays discoverable.
        !collapsed &&
          'can-hover:opacity-0 can-hover:peer-hover:opacity-100 can-hover:peer-focus-visible:opacity-100'
      )}
    >
      <ChevronDown
        className={cn(
          'size-3 transition-transform duration-150 ease-out motion-reduce:transition-none',
          collapsed && '-rotate-90'
        )}
      />
    </span>
  )
}
