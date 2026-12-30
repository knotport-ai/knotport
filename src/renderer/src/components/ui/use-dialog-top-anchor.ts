import { useCallback, type RefCallback } from 'react'

/** Reads what `useDialogTopAnchor` measures; the last value keeps a tall dialog inside the window. */
export const DIALOG_TOP_ANCHOR_CLASS =
  'top-[max(1rem,min(50%_-_var(--dialog-opened-height,0px)_/_2,100%_-_1rem_-_var(--dialog-height,0px)))] translate-y-0'

/** While a dialog still fades in, nobody has aimed at it yet, so an answer that quick may centre it again. */
const OPENING_MS = 200

/**
 * Holds a dialog's top edge where it opened, so its title and fields stay under the pointer while a
 * message or a result changes its height. It grows downward and only moves up once it would otherwise
 * leave the window. A resized window centres it again.
 */
export function useDialogTopAnchor(enabled: boolean): RefCallback<HTMLElement> {
  return useCallback(
    (node) => {
      if (!node || !enabled) {
        return
      }
      const measure = (): void =>
        node.style.setProperty('--dialog-height', `${node.offsetHeight}px`)
      const center = (): void => {
        node.style.setProperty('--dialog-opened-height', `${node.offsetHeight}px`)
        measure()
      }
      center()
      const openedAt = performance.now()
      // Delivered before the frame is painted, so a growing dialog never shows past the window's edge.
      const observer = new ResizeObserver(() =>
        performance.now() - openedAt < OPENING_MS ? center() : measure()
      )
      observer.observe(node)
      window.addEventListener('resize', center)
      return () => {
        observer.disconnect()
        window.removeEventListener('resize', center)
      }
    },
    [enabled]
  )
}
