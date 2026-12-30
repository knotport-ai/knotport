/** An element's text without what a busy button keeps hidden to hold its width. */
export function shownText(element: Element): string {
  const copy = element.cloneNode(true)
  if (copy instanceof Element) {
    copy.querySelectorAll('[aria-hidden="true"]').forEach((hidden) => hidden.remove())
  }
  return copy.textContent?.trim() ?? ''
}
