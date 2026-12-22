import { useEffect } from 'react'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { onMcpServersChanged } from '@/lib/mcp-servers-changed-window-event'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import type { BotChangeInterest } from '../../../../../shared/bots/bot-change-scope'
import type { SettingsHostScope } from '../host-scope/settings-host-scope'
import { announceConnectionsChange } from './connections-changed'

const INTEREST: BotChangeInterest = { kinds: ['bot', 'settings'] }
/** One change can bring several notices, and each page reads the host more than once. */
const SETTLE_MS = 150

/** Reads every open Connections list again when another window, the phone, the CLI or a bot's own
 *  Connectors tab changed what they show. */
export function useConnectionsLiveSync({ target, available }: SettingsHostScope): void {
  const hostId = getRuntimeTargetHostId(target)
  useEffect(() => {
    if (!available) {
      return undefined
    }
    let settling: ReturnType<typeof setTimeout> | undefined
    const soon = (): void => {
      clearTimeout(settling)
      settling = setTimeout(announceConnectionsChange, SETTLE_MS)
    }
    const stops = [onBotsChanged(soon, hostId, INTEREST), onMcpServersChanged(soon, hostId)]
    return () => {
      clearTimeout(settling)
      stops.forEach((stop) => stop())
    }
  }, [available, hostId])
}
