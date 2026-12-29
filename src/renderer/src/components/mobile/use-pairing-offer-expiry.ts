import { useEffect, useEffectEvent } from 'react'

// Main reuses an offer only with more than a minute left, so a refresh here mints a fresh one.
export const PAIRING_OFFER_REFRESH_LEAD_MS = 60_000
// Timers stall while the computer sleeps; recheck the wall clock so a woken screen never keeps an expired code.
export const PAIRING_OFFER_WALL_CLOCK_RECHECK_MS = 15_000

/** Calls `onDue` at `expiresAt - leadMs` while this surface is mounted and visible. */
export function usePairingOfferExpiry(
  expiresAt: number | null,
  onDue: () => void,
  leadMs = PAIRING_OFFER_REFRESH_LEAD_MS
): void {
  const fire = useEffectEvent(onDue)

  useEffect(() => {
    // Hosts that send no expiry keep codes valid until scanned.
    if (typeof expiresAt !== 'number') {
      return
    }
    const dueAt = expiresAt - leadMs
    let timer: number | null = null
    let firedAt: number | null = null
    const disarm = (): void => {
      if (timer !== null) {
        window.clearTimeout(timer)
        timer = null
      }
    }
    const check = (): void => {
      disarm()
      // Hidden windows recheck on return instead of minting codes nobody can see.
      if (document.visibilityState === 'hidden') {
        return
      }
      const now = Date.now()
      if (now < dueAt) {
        // An interim recheck, or a timer firing a little early, comes back here and keeps waiting.
        timer = window.setTimeout(check, Math.min(dueAt - now, PAIRING_OFFER_WALL_CLOCK_RECHECK_MS))
        return
      }
      // One return can wake, show and focus the window; it asks for one code.
      if (firedAt !== null && Math.abs(now - firedAt) < PAIRING_OFFER_WALL_CLOCK_RECHECK_MS) {
        return
      }
      firedAt = now
      fire()
    }
    // A code already due waits for the effect to end: its owner is still being mounted.
    timer = window.setTimeout(
      check,
      Math.min(Math.max(0, dueAt - Date.now()), PAIRING_OFFER_WALL_CLOCK_RECHECK_MS)
    )
    // Checked at once, not on a timer: the window must not come back showing a code that has expired.
    document.addEventListener('visibilitychange', check)
    window.addEventListener('focus', check)
    const stopResume = window.api?.ui?.onSystemResumed?.(check)
    return () => {
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('focus', check)
      stopResume?.()
      disarm()
    }
  }, [expiresAt, leadMs])
}
