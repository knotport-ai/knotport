import { useEffect, useState } from 'react'

// The answer holds for the whole launch, so reopening Settings starts from it.
let lastAnswer: boolean | null = null

/** Whether this copy of Knotport may download and install updates by itself; null until main says. */
export function useBackgroundInstallSupport(enabled: boolean): boolean | null {
  const [supported, setSupported] = useState(lastAnswer)
  useEffect(() => {
    if (!enabled) {
      return
    }
    let cancelled = false
    const answer = (value: boolean): void => {
      lastAnswer = value
      if (!cancelled) {
        setSupported(value)
      }
    }
    const read = window.api.updater.supportsBackgroundInstall
    void Promise.resolve(read ? read() : false).then(answer, (error: unknown) => {
      console.warn('[updates] Could not read whether updates install by themselves:', error)
      answer(false)
    })
    return () => {
      cancelled = true
    }
  }, [enabled])
  return enabled && supported
}
