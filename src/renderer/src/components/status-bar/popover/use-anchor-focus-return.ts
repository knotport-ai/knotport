import { useRef, type RefObject } from 'react'

/**
 * Focus for a popover that hangs from an element that is not its trigger: closing it from the keyboard or a button
 * returns focus to that element, and clicking elsewhere leaves focus where the click put it.
 */
export function useAnchorFocusReturn(anchorRef: RefObject<HTMLElement | null>): {
  onInteractOutside: () => void
  onCloseAutoFocus: (event: Event) => void
} {
  const leftByClick = useRef(false)
  return {
    onInteractOutside: () => {
      leftByClick.current = true
    },
    onCloseAutoFocus: (event) => {
      event.preventDefault()
      if (!leftByClick.current) {
        anchorRef.current?.focus({ preventScroll: true })
      }
      leftByClick.current = false
    }
  }
}
