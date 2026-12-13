import { useEffect, useState } from 'react'
import { readPrefersReducedMotion } from './theme/usePrefersReducedMotion'

export function useAnimatedCollapseOpen(
  open: boolean,
  durationMs = 200
): { mounted: boolean; expanded: boolean } {
  const [mounted, setMounted] = useState(open)
  const [expanded, setExpanded] = useState(open)

  if (open && !mounted) {
    setMounted(true)
  }
  if (!open && expanded) {
    setExpanded(false)
  }

  useEffect(() => {
    if (open) {
      if (readPrefersReducedMotion()) {
        setExpanded(true)
        return
      }
      const frame = requestAnimationFrame(() => {
        setExpanded(true)
      })
      return () => cancelAnimationFrame(frame)
    }
    if (readPrefersReducedMotion()) {
      setMounted(false)
      return
    }
    const timer = window.setTimeout(() => {
      setMounted(false)
    }, durationMs)
    return () => window.clearTimeout(timer)
  }, [durationMs, open])

  return { mounted, expanded }
}
