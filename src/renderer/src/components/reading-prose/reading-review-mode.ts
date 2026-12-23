import { useSyncExternalStore } from 'react'

/** `reading` draws plain text; `review` lets the prose font underline possible clichés. */
export type ReadingReviewMode = 'reading' | 'review'

// One mode for every open document in the window, back to Reading on the next launch.
let mode: ReadingReviewMode = 'reading'
const listeners = new Set<() => void>()

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function getMode(): ReadingReviewMode {
  return mode
}

export function setReadingReviewMode(next: ReadingReviewMode): void {
  if (next === mode) {
    return
  }
  mode = next
  for (const listener of listeners) {
    listener()
  }
}

export function useReadingReviewMode(): ReadingReviewMode {
  return useSyncExternalStore(subscribe, getMode, getMode)
}

/** The attribute reading-prose.css keys the font's contextual alternates on. */
export function readingReviewAttribute(value: ReadingReviewMode): 'on' | undefined {
  return value === 'review' ? 'on' : undefined
}
