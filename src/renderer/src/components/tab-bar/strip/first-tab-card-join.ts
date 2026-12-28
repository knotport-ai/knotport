// The first tab, selected and standing on its card's left edge, makes that corner of the card square. The strip works
// this out and marks the card with data-first-tab-joined, so the card never needs a :has() over its whole page.
const CARD = '[data-workspace-shell-content], [data-right-sidebar-card]'
const JOINED_FIRST_TAB =
  ':is([data-pinned-home-slot], .terminal-tab-strip:not([data-pinned-home-adjacent])) > [data-active-tab-slot]:first-child'

const joinedRowsByCard = new WeakMap<Element, Set<Element>>()
const trackedRows = new Set<() => void>()

function setJoined(card: Element, row: Element, joined: boolean): void {
  const rows = joinedRowsByCard.get(card) ?? new Set<Element>()
  joinedRowsByCard.set(card, rows)
  if (joined) {
    rows.add(row)
  } else {
    rows.delete(row)
  }
  if (card.hasAttribute('data-first-tab-joined') !== rows.size > 0) {
    card.toggleAttribute('data-first-tab-joined', rows.size > 0)
  }
}

/** Whether a [data-tab-strip-row]'s first tab is selected, so it joins the card wherever the row starts on its edge. */
export function isFirstTabSelected(row: Element): boolean {
  return row.querySelector(JOINED_FIRST_TAB) !== null
}

/** Ref callback for a [data-tab-strip-row] that can sit flush with its card's left edge. */
export function trackFirstTabCardJoin(row: HTMLElement | null): (() => void) | undefined {
  if (!row) {
    return undefined
  }
  let card: Element | null = null
  const sync = (): void => {
    const next = row.closest(CARD)
    if (card && card !== next) {
      setJoined(card, row, false)
    }
    card = next
    if (card) {
      setJoined(card, row, row.hasAttribute('data-tab-strip-flush') && isFirstTabSelected(row))
    }
  }
  sync()
  // Tabs open, close, reorder and scroll through a window of their own, so the strip itself is watched. The callback
  // runs before the next paint.
  const observer = new MutationObserver(sync)
  observer.observe(row, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['data-tab-strip-flush', 'data-active-tab-slot', 'data-pinned-home-adjacent']
  })
  trackedRows.add(sync)
  return () => {
    observer.disconnect()
    trackedRows.delete(sync)
    if (card) {
      setJoined(card, row, false)
    }
  }
}

/** Brings the marks up to date now, for a caller that measures in the same commit. */
export function syncFirstTabCardJoins(): void {
  for (const sync of trackedRows) {
    sync()
  }
}
