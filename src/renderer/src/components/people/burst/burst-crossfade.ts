// The reduced-motion change between a burst's two layouts.
const CROSSFADE_MS = 120

/** Both layouts are mounted. Returns no animation when there is nothing to fade. */
export function crossfadeBurst(root: HTMLElement, folded: boolean): Animation[] {
  const row = root.querySelector<HTMLElement>(':scope > [data-burst-merged]')
  if (!row || typeof row.animate !== 'function') {
    return []
  }
  const expanded = [...root.querySelectorAll<HTMLElement>(':scope > [data-contact-message]')]
  if (folded) {
    root.style.height = `${row.getBoundingClientRect().height}px`
    root.style.overflow = 'clip'
  }
  const show = [{ opacity: 0 }, { opacity: 1 }]
  const timing: KeyframeAnimationOptions = { duration: CROSSFADE_MS, fill: 'both' }
  return [
    row.animate(show, { ...timing, direction: folded ? 'normal' : 'reverse' }),
    ...expanded.map((element) =>
      element.animate(show, { ...timing, direction: folded ? 'reverse' : 'normal' })
    )
  ]
}
