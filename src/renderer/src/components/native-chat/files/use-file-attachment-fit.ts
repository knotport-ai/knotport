import { useLayoutEffect, type RefObject } from 'react'

/** The laid-out width. A new bubble scales in, and its client rects are smaller than its layout until it settles. */
function layoutWidth(element: HTMLElement): number {
  return Number.parseFloat(getComputedStyle(element).width)
}

/**
 * Closes the gap a cut-off head leaves before its tail: the browser drops whole characters, so up to one character of
 * space is left after the ellipsis. The head is narrowed to the characters it does show.
 */
function closeNameGap(head: HTMLElement): void {
  head.style.width = ''
  const text = head.firstChild
  const context = document.createElement('canvas').getContext('2d')
  if (!text?.textContent || head.scrollWidth <= head.clientWidth || !context) {
    return
  }
  const { font, letterSpacing } = getComputedStyle(head)
  context.font = font
  context.letterSpacing = letterSpacing === 'normal' ? '0px' : letterSpacing
  const ellipsis = context.measureText('…').width
  const width = layoutWidth(head)
  const scale = head.getBoundingClientRect().width / width || 1
  const room = width - ellipsis
  const range = document.createRange()
  const widthOf = (length: number): number => {
    range.setStart(text, 0)
    range.setEnd(text, length)
    return range.getBoundingClientRect().width / scale
  }
  let shown = 0
  let cut = text.textContent.length
  while (cut - shown > 1) {
    const middle = Math.floor((shown + cut) / 2)
    if (widthOf(middle) <= room) {
      shown = middle
    } else {
      cut = middle
    }
  }
  // `and-…v3.pdf` reads as a broken word; `and…v3.pdf` does not.
  while (shown > 1 && /[-_. ]/.test(text.textContent[shown - 1]!)) {
    shown -= 1
  }
  head.style.width = `${widthOf(shown) + ellipsis + 0.5}px`
}

/**
 * Fits files to what they show, again whenever their column or one of them changes width. With `hugLines` the list
 * itself narrows to its widest line: a wrapped row asks for the width of all its files on one line, which would leave
 * its bubble padded with empty space.
 */
export function useFileAttachmentFit(
  list: RefObject<HTMLElement | null>,
  fileCount: number,
  hugLines = false
): void {
  useLayoutEffect(() => {
    const element = list.current
    if (!element || fileCount === 0 || typeof ResizeObserver === 'undefined') {
      return
    }
    const fit = (): void => {
      element.style.width = ''
      const heads = element.querySelectorAll<HTMLElement>('[data-file-attachment-name-head]')
      heads.forEach(closeNameGap)
      if (!hugLines || fileCount < 2) {
        return
      }
      const files = Array.from(element.children).filter((file) => file instanceof HTMLElement)
      const start = files[0]?.offsetLeft ?? 0
      // Offsets are whole pixels, so one more keeps the widest line from wrapping.
      const width = Math.ceil(
        Math.max(...files.map((file) => file.offsetLeft - start + layoutWidth(file))) + 0.5
      )
      if (width > 0) {
        element.style.width = `${width}px`
      }
    }
    fit()
    const column = element.closest('[data-native-chat-message-id]') ?? element.parentElement
    const observer = new ResizeObserver(fit)
    for (const watched of [column, ...element.children]) {
      if (watched) {
        observer.observe(watched)
      }
    }
    return () => observer.disconnect()
  }, [fileCount, hugLines, list])
}
