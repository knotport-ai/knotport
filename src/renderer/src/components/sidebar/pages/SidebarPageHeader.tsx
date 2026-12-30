import React from 'react'
import { SidebarRowName } from '@/components/sidebar/SidebarRowName'

/** A page's one quiet line above its list: what is in it on the left, its controls on the right. */
export function SidebarPageHeader({
  summary,
  children
}: {
  summary: string | null
  children?: React.ReactNode
}): React.JSX.Element {
  return (
    <div
      data-sidebar-page-header=""
      className="@container/page-header flex h-[30px] shrink-0 items-center justify-between gap-1.5 pr-2 pl-[13px]"
    >
      <SidebarRowName className="text-[11.5px] leading-4 text-(--shell-muted-foreground) tabular-nums">
        {summary}
      </SidebarRowName>
      <div className="flex shrink-0 items-center gap-0.5">{children}</div>
    </div>
  )
}
