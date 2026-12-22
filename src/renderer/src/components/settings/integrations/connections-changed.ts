// The groups of Settings › Connections each read the host; a change made in one tells the others.
const listeners = new Set<() => void>()

export function announceConnectionsChange(): void {
  for (const listener of listeners) {
    listener()
  }
}

/** Runs on a change made on the page and when the window comes back to the front. */
export function onConnectionsChange(listener: () => void): () => void {
  listeners.add(listener)
  window.addEventListener('focus', listener)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('focus', listener)
  }
}
