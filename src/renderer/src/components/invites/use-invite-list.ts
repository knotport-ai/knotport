// A list the service owns. Only the latest question counts: an answer that started before a change, or before
// a later question, would bring back what is gone.
import { useCallback, useEffect, useRef, useState } from 'react'
import { useMountedRef } from '@/hooks/useMountedRef'

type Answer<T, E> = { ok: true; value: readonly T[] } | { ok: false; error: E }

export type InviteList<T, E> = {
  /** Null until the first answer. */
  items: readonly T[] | null
  error: E | null
  reload: () => void
  /** Reads again behind what is shown; a failure then leaves that as it is. */
  refresh: () => void
  /** After the service took a change: shows it at once, then reads the list again. */
  change: (apply: (items: readonly T[]) => readonly T[]) => void
}

/** `read` must stay the same function for as long as it asks for the same list. */
export function useInviteList<T, E>(
  read: () => Promise<Answer<T, E>>,
  idOf: (item: T) => string
): InviteList<T, E> {
  const mounted = useMountedRef()
  const asked = useRef(0)
  const shown = useRef<readonly T[] | null>(null)
  const id = useRef(idOf)
  const [items, setItems] = useState<readonly T[] | null>(null)
  const [error, setError] = useState<E | null>(null)

  const show = useCallback((next: readonly T[]) => {
    const seen = new Set<string>()
    shown.current = next.filter((item) => {
      const key = id.current(item)
      return seen.has(key) ? false : seen.add(key)
    })
    setItems(shown.current)
  }, [])

  const ask = useCallback(
    async (quiet: boolean): Promise<void> => {
      asked.current += 1
      const turn = asked.current
      const answer = await read()
      if (!mounted.current || turn !== asked.current) {
        return
      }
      if (answer.ok) {
        show(answer.value)
        setError(null)
      } else if (!quiet || shown.current === null) {
        setError(answer.error)
      }
    },
    [mounted, read, show]
  )
  const refresh = useCallback(() => void ask(true), [ask])
  const reload = useCallback(() => {
    setError(null)
    void ask(false)
  }, [ask])
  useEffect(reload, [reload])

  return {
    items,
    error,
    reload,
    refresh,
    change: (apply) => {
      if (shown.current) {
        show(apply(shown.current))
      }
      refresh()
    }
  }
}
