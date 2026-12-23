import { useEffect, useState } from 'react'
import { callBotRpc } from '@/lib/bot-hosts'
import type { Bot } from '../../../../shared/bot-types'
import type { SharedBotSession } from '../../../../shared/bots/shared-bot-session'

/** A run is listed a moment before its session starts, so one not found yet is asked for again. */
const RETRY_MS = 1500

export type SharedBotSessionLookup = {
  session: SharedBotSession | null
  settled: boolean
  failed: boolean
}

/** The hidden session of one of the owner's bots, by the run it answers or by its own id. */
export function useSharedBotSession(
  bot: Bot,
  ref: { runId: string } | { sessionId: string }
): SharedBotSessionLookup {
  const { id: botId, hostId } = bot
  const runId = 'runId' in ref ? ref.runId : undefined
  const sessionId = 'sessionId' in ref ? ref.sessionId : undefined
  const [lookup, setLookup] = useState<SharedBotSessionLookup>({
    session: null,
    settled: false,
    failed: false
  })
  useEffect(() => {
    let live = true
    let timer: number | undefined
    const read = async (): Promise<void> => {
      let next: SharedBotSessionLookup
      try {
        const { session } = await callBotRpc<{ session: SharedBotSession | null }>(
          { hostId },
          'bots.items.owner.sharedSession',
          { botId, ...(runId ? { runId } : {}), ...(sessionId ? { sessionId } : {}) }
        )
        next = { session, settled: true, failed: false }
      } catch {
        next = { session: null, settled: true, failed: true }
      }
      if (!live) {
        return
      }
      setLookup(next)
      if (!next.session) {
        timer = window.setTimeout(() => void read(), RETRY_MS)
      }
    }
    void read()
    return () => {
      live = false
      window.clearTimeout(timer)
    }
  }, [botId, hostId, runId, sessionId])
  return lookup
}
