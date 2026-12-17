/** Anchor the first character of the reader's middle line. Row tops alone lose the
 * reading position when a single long paragraph rewraps. */
export function sidebarReadingAnchor(viewport: HTMLElement): (() => number | null) | null {
  const doc = viewport.ownerDocument
  const bounds = viewport.getBoundingClientRect()
  const y = bounds.top + bounds.height / 2
  const center = doc.caretPositionFromPoint?.(bounds.left + bounds.width / 2, y)
  if (!center || !viewport.contains(center.offsetNode)) {
    return null
  }
  const block = center.offsetNode.parentElement?.closest('p')
  const start = block && doc.caretPositionFromPoint(block.getBoundingClientRect().left + 1, y)
  const caret = start && block?.contains(start.offsetNode) ? start : center
  const range = doc.createRange()
  range.setStart(caret.offsetNode, caret.offset)
  range.collapse(true)
  const top = range.getClientRects()[0]?.top
  if (top === undefined || Math.abs(top - y) > 48) {
    return null
  }
  return () => {
    if (!viewport.contains(caret.offsetNode)) {
      return null
    }
    const current = range.getClientRects()[0]?.top
    return current === undefined ? null : current - top
  }
}
