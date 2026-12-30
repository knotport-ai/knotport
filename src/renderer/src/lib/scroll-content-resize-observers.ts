/** Told when a scroller or anything directly inside it changes size, children added later included. */
export function bindScrollContentResizeObservers(
  scroller: HTMLElement,
  onResize: () => void
): () => void {
  const resizeObserver = new ResizeObserver(onResize)

  const observeTargets = (): void => {
    resizeObserver.disconnect()
    resizeObserver.observe(scroller)
    for (const child of scroller.children) {
      if (child instanceof HTMLElement) {
        resizeObserver.observe(child)
      }
    }
  }

  observeTargets()

  const mutationObserver = new MutationObserver(() => {
    observeTargets()
    onResize()
  })
  mutationObserver.observe(scroller, { childList: true })

  return () => {
    resizeObserver.disconnect()
    mutationObserver.disconnect()
  }
}
