import { useEffect, useState } from 'react'
import { isKnotportWindowForegroundFocused } from '@/attention/knotport-window-foreground-focus'

export function useWindowForegroundFocused(): boolean {
  const [focused, setFocused] = useState(isKnotportWindowForegroundFocused)
  useEffect(() => {
    const sync = (): void => setFocused(isKnotportWindowForegroundFocused())
    window.addEventListener('focus', sync)
    window.addEventListener('blur', sync)
    document.addEventListener('visibilitychange', sync)
    return () => {
      window.removeEventListener('focus', sync)
      window.removeEventListener('blur', sync)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [])
  return focused
}
