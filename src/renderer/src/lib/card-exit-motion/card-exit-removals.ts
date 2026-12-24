// Cards the owner just closed, dropped from their lists at once rather than when the host's next read
// arrives. An entry hides a card only while the card still reads as it did when it was closed (same
// signature): once the host's read shows the new state the card shows wherever that state belongs.
// A failed write restores it; a forgotten entry expires.
import { useMemo, useSyncExternalStore } from 'react'

const EXPIRE_MS = 30_000

type Entry = { signature: string; at: number }

const entries = new Map<string, Entry>()
const listeners = new Set<() => void>()
let version = 0
let sweep: ReturnType<typeof setTimeout> | null = null

function notify(): void {
  version++
  for (const listener of listeners) {
    listener()
  }
}

function scheduleSweep(): void {
  if (sweep || entries.size === 0) {
    return
  }
  sweep = setTimeout(() => {
    sweep = null
    const now = Date.now()
    let changed = false
    for (const [key, entry] of entries) {
      if (now - entry.at >= EXPIRE_MS) {
        entries.delete(key)
        changed = true
      }
    }
    if (changed) {
      notify()
    }
    scheduleSweep()
  }, EXPIRE_MS)
}

/** Drops the card from every list showing it; the returned function brings it back. */
export function removeCardAtOnce(key: string, signature: string): () => void {
  const entry = { signature, at: Date.now() }
  entries.set(key, entry)
  scheduleSweep()
  notify()
  return () => {
    if (entries.get(key) === entry) {
      entries.delete(key)
      notify()
    }
  }
}

export type ExitingCardTest = (key: string, signature: string) => boolean

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

const readVersion = () => version

/** Whether a card is gone for now; a new function each time the set changes. */
export function useExitingCards(): ExitingCardTest {
  const current = useSyncExternalStore(subscribe, readVersion, readVersion)
  return useMemo(() => {
    void current
    if (entries.size === 0) {
      return () => false
    }
    const snapshot = new Map(entries)
    return (key: string, signature: string) => snapshot.get(key)?.signature === signature
  }, [current])
}

/** For tests: forget every entry. */
export function resetCardRemovals(): void {
  entries.clear()
  if (sweep) {
    clearTimeout(sweep)
    sweep = null
  }
  notify()
}
