import { isShortened } from './smart-truncate-fit'

// Both sizes are rounded to whole pixels, so text that fits can still read one pixel too long.
const ROUNDING_PX = 1

/** Text on one line that runs past its box, or is drawn shortened to stay in it. */
export function isLineCutOff(element: HTMLElement): boolean {
  return isShortened(element) || element.scrollWidth > element.clientWidth + ROUNDING_PX
}

/** Text that runs past its box: a line that is too long, or a clamped block with lines left over. */
export function isTextCutOff(element: HTMLElement): boolean {
  if (isLineCutOff(element)) {
    return true
  }
  // Tall glyphs reach out of a tight single line without being cut, so only wrapped text counts here.
  return (
    element.scrollHeight > element.clientHeight + ROUNDING_PX &&
    getComputedStyle(element).whiteSpace !== 'nowrap'
  )
}

/**
 * A line of pieces side by side (words, names, chips), any of which may be the one that gives way.
 * Words for screen readers only are not in the line: they sit in a tiny box of their own.
 */
export function hasPieceCutOff(line: HTMLElement): boolean {
  return [...line.querySelectorAll<HTMLElement>('*')].some(
    (piece) =>
      isLineCutOff(piece) &&
      (piece.textContent ?? '').trim() !== '' &&
      getComputedStyle(piece).position !== 'absolute'
  )
}

/** A label that hides some of its text: its own box cuts it off, or that of a piece in it. */
export function isLabelCutOff(label: HTMLElement): boolean {
  return isTextCutOff(label) || hasPieceCutOff(label)
}
