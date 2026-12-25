// One small value per bot, kept in this window's storage and followed by whatever shows it.
import { useCallback, useSyncExternalStore } from 'react'

export type BotStoredRecord<T> = {
  read: (botId: string) => T | undefined
  write: (botId: string, value: T) => void
  useValue: (botId: string) => T | undefined
}

/** `valid` drops what another build or a hand edit left there. */
export function createBotStoredRecord<T extends string | number | boolean>(
  key: string,
  valid: (value: unknown) => value is T
): BotStoredRecord<T> {
  let values: Map<string, T> | null = null
  const listeners = new Set<() => void>()

  const load = (): Map<string, T> => {
    try {
      const stored: unknown = JSON.parse(window.localStorage.getItem(key) ?? '{}')
      return new Map(
        stored && typeof stored === 'object'
          ? Object.entries(stored).flatMap(([id, value]) => (valid(value) ? [[id, value]] : []))
          : []
      )
    } catch {
      return new Map()
    }
  }
  const current = (): Map<string, T> => (values ??= load())
  const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }

  return {
    read: (botId) => current().get(botId),
    write: (botId, value) => {
      if (current().get(botId) === value) {
        return
      }
      // Over what storage holds now, so another window's bots keep theirs.
      const next = new Map([...current(), ...load(), [botId, value] as const])
      values = next
      try {
        window.localStorage.setItem(key, JSON.stringify(Object.fromEntries(next)))
      } catch {}
      listeners.forEach((listener) => listener())
    },
    useValue: (botId) =>
      useSyncExternalStore(
        subscribe,
        useCallback(() => current().get(botId), [botId])
      )
  }
}
