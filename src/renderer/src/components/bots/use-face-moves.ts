import { useSyncExternalStore } from 'react'
import { isKnotportWindowForegroundFocused } from '@/attention/knotport-window-foreground-focus'
import { readPrefersReducedMotion } from '@/hooks/theme/usePrefersReducedMotion'

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'

function subscribeToFaceMotion(onChange: () => void): () => void {
  const media =
    typeof window.matchMedia === 'function' ? window.matchMedia(REDUCED_MOTION_QUERY) : null
  window.addEventListener('focus', onChange)
  window.addEventListener('blur', onChange)
  document.addEventListener('visibilitychange', onChange)
  media?.addEventListener('change', onChange)
  return () => {
    window.removeEventListener('focus', onChange)
    window.removeEventListener('blur', onChange)
    document.removeEventListener('visibilitychange', onChange)
    media?.removeEventListener('change', onChange)
  }
}

const facesMove = (): boolean => isKnotportWindowForegroundFocused() && !readPrefersReducedMotion()
const subscribeToNothing = (): (() => void) => () => {}
const stayStill = (): boolean => false

/** A face its caller lets move does so only while this window is in front and motion is welcome: a
 *  hidden or unfocused window, one launched in the background included, keeps every face still. */
export function useFaceMoves(moving: boolean): boolean {
  return useSyncExternalStore(
    moving ? subscribeToFaceMotion : subscribeToNothing,
    moving ? facesMove : stayStill
  )
}
