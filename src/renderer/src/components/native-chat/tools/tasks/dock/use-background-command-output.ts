import { useEffect, useState } from 'react'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { RuntimeClientTarget } from '../../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import {
  BACKGROUND_COMMAND_OUTPUT_METHOD,
  type BackgroundCommandOutput
} from '../../../../../../../shared/agent-session/background-tasks/background-command-output'

/** How often a running command's output is read again while it is shown. */
const LIVE_READ_MS = 1500

export type BackgroundCommandOutputRead =
  | { status: 'loading' }
  /** The host cannot say (an older host, or the read failed). */
  | { status: 'unavailable' }
  | { status: 'ready'; output: BackgroundCommandOutput }

/** One command's output while it is shown: read again every second and a half while it runs, and
 *  once more when it ends. The last answer stays on screen while the next one is read. */
export function useBackgroundCommandOutput(input: {
  target: RuntimeClientTarget
  sessionId: string
  taskId: string | undefined
  live: boolean
  enabled: boolean
}): BackgroundCommandOutputRead {
  const { target, sessionId, taskId, live, enabled } = input
  const [read, setRead] = useState<{ key: string; value: BackgroundCommandOutputRead } | null>(null)
  const key = `${sessionId}\0${taskId ?? ''}`
  useEffect(() => {
    if (!enabled || !taskId) {
      return
    }
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const tick = async (): Promise<void> => {
      let value: BackgroundCommandOutputRead
      try {
        value = {
          status: 'ready',
          output: await callRuntimeRpc<BackgroundCommandOutput>(
            target,
            BACKGROUND_COMMAND_OUTPUT_METHOD,
            { sessionId, taskId }
          )
        }
      } catch {
        value = { status: 'unavailable' }
      }
      if (cancelled) {
        return
      }
      setRead((previous) =>
        // A failed refresh keeps the output already shown.
        value.status === 'unavailable' && previous?.key === key && previous.value.status === 'ready'
          ? previous
          : { key, value }
      )
      if (live) {
        timer = setTimeout(() => void tick(), LIVE_READ_MS)
      }
    }
    void tick()
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [enabled, key, live, sessionId, target, taskId])
  return read?.key === key ? read.value : { status: 'loading' }
}
