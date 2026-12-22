import { useCallback, useEffect, useRef, useState } from 'react'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { SettingsHostScope } from '../host-scope/settings-host-scope'
import { onConnectionsChange } from './connections-changed'

export type HostRead<T> = {
  /** Null until the host answers, and for a host without the method. */
  data: T | null
  /** The host answered the last read with an error, as one from before this page does. */
  failed: boolean
  reload: () => Promise<void>
  /** Shows an answer another call brought, or a change the host has yet to confirm. */
  replace: (change: (data: T) => T) => void
}

/** One parameterless read of the host Settings shows, kept fresh while the page is open. */
export function useHostRead<T>(hostScope: SettingsHostScope, method: string): HostRead<T> {
  const { target, available } = hostScope
  const [data, setData] = useState<T | null>(null)
  const [failed, setFailed] = useState(false)
  // Only the latest read may land: a slow one from before a change would undo it on screen.
  const latest = useRef(0)

  const reload = useCallback(async () => {
    const turn = ++latest.current
    try {
      const answer = await callRuntimeRpc<T>(target, method, {})
      if (turn === latest.current) {
        setData(answer)
        setFailed(false)
      }
    } catch {
      if (turn === latest.current) {
        setFailed(true)
      }
    }
  }, [method, target])

  useEffect(() => {
    setData(null)
    setFailed(false)
    if (!available) {
      return undefined
    }
    void reload()
    const stop = onConnectionsChange(() => void reload())
    return () => {
      latest.current += 1
      stop()
    }
  }, [available, reload])

  const replace = useCallback((change: (data: T) => T) => {
    latest.current += 1
    setData((current) => (current === null ? current : change(current)))
  }, [])

  return { data, failed, reload, replace }
}
