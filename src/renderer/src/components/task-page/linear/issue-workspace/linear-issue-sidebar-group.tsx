import React from 'react'

/**
 * One group of the issue sidebar. The sidebar is a single filled panel; its groups sit on that fill,
 * split by a hairline, each named by a quiet label above its controls.
 */
export function LinearIssueSidebarGroup({
  label,
  children
}: {
  label: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <section className="p-3">
      <div className="px-2 pb-1 text-xs font-medium text-muted-foreground">{label}</div>
      {children}
    </section>
  )
}
