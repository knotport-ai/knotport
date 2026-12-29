// Both sizes are rounded to whole pixels, so text that fits can still read one pixel too long.
const ROUNDING_PX = 1

/** Text on one line that runs past its box. */
export function isLineCutOff(element: HTMLElement): boolean {
  return element.scrollWidth > element.clientWidth + ROUNDING_PX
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
