import { useEffect, useEffectEvent } from 'react'

const escapeOwners = new Map<string, number>()

export function guestOwnsEscape(pageId: string): boolean {
  return escapeOwners.has(pageId)
}

/** Escape typed in the focused page never reaches the renderer; main hands it back per page. */
export function useGuestEscape(
  browserPageId: string,
  enabled: boolean,
  onEscape: () => void
): void {
  const handleEscape = useEffectEvent(onEscape)
  useEffect(() => {
    if (!enabled) {
      return
    }
    escapeOwners.set(browserPageId, (escapeOwners.get(browserPageId) ?? 0) + 1)
    const off = window.api.browser.onGuestEscape((event) => {
      if (event.browserPageId === browserPageId) {
        handleEscape()
      }
    })
    return () => {
      off()
      const remaining = (escapeOwners.get(browserPageId) ?? 1) - 1
      if (remaining) {
        escapeOwners.set(browserPageId, remaining)
      } else {
        escapeOwners.delete(browserPageId)
      }
    }
  }, [browserPageId, enabled])
}
