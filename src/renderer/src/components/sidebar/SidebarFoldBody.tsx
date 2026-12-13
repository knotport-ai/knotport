import { useEffect, useState, type ReactNode } from 'react'
import { readPrefersReducedMotion } from '@/hooks/theme/usePrefersReducedMotion'

export function useSidebarFoldPresence(open: boolean): boolean {
  const [wasOpen, setWasOpen] = useState(open)
  const animateClose = !open && wasOpen && !readPrefersReducedMotion()
  if (open && !wasOpen) {
    setWasOpen(true)
  }
  useEffect(() => {
    if (open || !wasOpen) {
      return
    }
    const timer = window.setTimeout(() => setWasOpen(false), animateClose ? 200 : 0)
    return () => window.clearTimeout(timer)
  }, [animateClose, open, wasOpen])
  return open || animateClose
}

export function SidebarFoldBody({
  open,
  children
}: {
  open: boolean
  children: ReactNode
}): React.JSX.Element {
  return (
    <div data-live-sidebar-fold="" data-open={open ? '' : undefined} inert={!open || undefined}>
      <div className="min-h-0 min-w-0 overflow-clip">{children}</div>
    </div>
  )
}
