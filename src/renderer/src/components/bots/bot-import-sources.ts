// The bots other apps keep on a computer bots run on, for Import from another app and the first-bot nudge.
import { useEffect, useState } from 'react'
import { botHostTarget } from '@/lib/bot-hosts'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { BotImportSource } from '../../../../shared/bots/bot-import'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'

export type BotImportSourcesRead =
  | { status: 'loading'; retry: () => void }
  | { status: 'ready'; sources: BotImportSource[]; retry: () => void }
  | { status: 'failed'; error: unknown; retry: () => void }

export async function readBotImportSources(hostId: ExecutionHostId): Promise<BotImportSource[]> {
  const { sources } = await callRuntimeRpc<{ sources: BotImportSource[] }>(
    botHostTarget(hostId),
    'bots.import.sources',
    {}
  )
  return sources
}

/** Read once each time `enabled` turns on or the host changes, so a dialog opened again sees bots added since. */
export function useBotImportSources(
  enabled: boolean,
  hostId: ExecutionHostId
): BotImportSourcesRead {
  const [attempt, setAttempt] = useState(0)
  const retry = (): void => setAttempt((count) => count + 1)
  const [read, setRead] = useState<
    | { status: 'loading' }
    | { status: 'ready'; sources: BotImportSource[] }
    | { status: 'failed'; error: unknown }
  >({ status: 'loading' })
  useEffect(() => {
    if (!enabled) {
      return
    }
    let live = true
    setRead({ status: 'loading' })
    readBotImportSources(hostId).then(
      (sources) => live && setRead({ status: 'ready', sources }),
      (error: unknown) => live && setRead({ status: 'failed', error })
    )
    return () => {
      live = false
    }
  }, [enabled, hostId, attempt])
  return { ...read, retry }
}
