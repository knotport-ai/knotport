import React, { useEffect, useLayoutEffect, useRef } from 'react'
import { cn } from '@/lib/class-names'
import { isSidebarLabelTruncated } from '@/components/ui/truncated-sidebar-label'

function markOverflow(element: HTMLElement | null): void {
  element?.toggleAttribute('data-overflow', isSidebarLabelTruncated(element))
}

/** A row's name that fades out at its edge, only while it is too long to fit. */
export function SidebarRowName({
  className,
  children
}: {
  className?: string
  children: React.ReactNode
}): React.JSX.Element {
  const node = useRef<HTMLSpanElement | null>(null)
  useEffect(() => {
    const element = node.current
    if (!element || typeof ResizeObserver === 'undefined') {
      return undefined
    }
    const observer = new ResizeObserver(() => markOverflow(element))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  // A new name or weight changes the text's width without resizing the box around it.
  useLayoutEffect(() => markOverflow(node.current), [children, className])
  return (
    <span ref={node} className={cn('sidebar-name-fade min-w-0 truncate', className)}>
      {children}
    </span>
  )
}
