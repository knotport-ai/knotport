/** The elements the pages controller moves, found once by their `data-part` names. */
export type SidebarPagesParts = {
  track: HTMLElement
  capsule: HTMLElement
  ink: HTMLElement
  /** Both copies of each tab: the muted row and the ink the capsule reveals. */
  tabs: { muted: HTMLElement[]; ink: HTMLElement[] }
  labels: { muted: HTMLElement[]; ink: HTMLElement[] }
  dots: HTMLElement[]
  search: HTMLElement
  searchFill: HTMLElement
  searchField: HTMLElement
  carousel: HTMLElement
  pages: HTMLElement[]
}

export function collectParts(bar: HTMLElement, host: HTMLElement): SidebarPagesParts {
  const one = (root: HTMLElement, name: string): HTMLElement =>
    root.querySelector<HTMLElement>(`[data-part="${name}"]`)!
  const all = (root: HTMLElement, name: string): HTMLElement[] => [
    ...root.querySelectorAll<HTMLElement>(`[data-part="${name}"]`)
  ]
  const muted = one(bar, 'tabs')
  const ink = one(bar, 'ink')
  return {
    track: one(bar, 'track'),
    capsule: one(bar, 'capsule'),
    ink,
    tabs: { muted: all(muted, 'tab'), ink: all(ink, 'tab') },
    labels: { muted: all(muted, 'label'), ink: all(ink, 'label') },
    dots: all(muted, 'dot'),
    search: one(bar, 'search'),
    searchFill: one(bar, 'search-fill'),
    searchField: one(bar, 'search-field'),
    carousel: one(host, 'carousel'),
    pages: all(host, 'page')
  }
}
