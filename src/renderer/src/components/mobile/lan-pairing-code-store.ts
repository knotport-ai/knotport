import { useSyncExternalStore } from 'react'

// The short code travels beside the offer it stands for, so a stale code never shows under a new QR.
let current: { pairingUrl: string; code: string } | null = null
const listeners = new Set<() => void>()

export function setLanPairingCode(pairingUrl: string, code: string | undefined): void {
  current = code ? { pairingUrl, code } : null
  for (const listener of listeners) {
    listener()
  }
}

/** The code for this offer, or null when the offer has none or is not the one on screen. */
export function useLanPairingCode(pairingUrl: string | null): string | null {
  const value = useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    () => current
  )
  return pairingUrl !== null && value?.pairingUrl === pairingUrl ? value.code : null
}
