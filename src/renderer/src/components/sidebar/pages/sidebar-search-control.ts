/** The sidebar search's toggle while its field can be on screen; false when it closed or could not open. */
let toggle: (() => boolean) | null = null

export function registerSidebarSearch(next: () => boolean): () => void {
  toggle = next
  return () => {
    if (toggle === next) {
      toggle = null
    }
  }
}

/**
 * The search shortcut: the first press opens the sidebar's own field. False when that field is already open or has
 * nowhere to show, so the caller opens the palette that searches everything.
 */
export function openSidebarSearch(): boolean {
  return toggle?.() ?? false
}
