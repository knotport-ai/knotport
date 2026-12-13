import React from 'react'
import { cn } from '@/lib/class-names'

export function SidebarActiveDot({ className }: { className?: string }): React.JSX.Element {
  return (
    <span
      aria-hidden="true"
      data-sidebar-active-dot="true"
      className={cn('sidebar-active-dot size-[5.5px] shrink-0 rounded-full', className)}
    />
  )
}
