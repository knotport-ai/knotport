// Whether the inbox is mounted, and which visit this is. The unread projection host reads both: while the inbox
// is open it also builds the read rows past the history budget, and each bot's seen cursor is held as the visit
// opened so a row read only by its mark never flips mid-visit.
let openCount = 0
let visits = 0
const listeners = new Set<() => void>()

function notify(): void {
  listeners.forEach((listener) => listener())
}

/** Counts this inbox as open until the returned release runs. */
export function holdActivityInboxOpen(): () => void {
  openCount += 1
  if (openCount === 1) {
    visits += 1
  }
  notify()
  return () => {
    openCount -= 1
    notify()
  }
}

export function subscribeActivityInboxOpen(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function readActivityInboxOpen(): boolean {
  return openCount > 0
}

/** The open inbox's visit number (new each time it opens), or null while it is closed. */
export function readActivityInboxVisit(): number | null {
  return openCount > 0 ? visits : null
}
