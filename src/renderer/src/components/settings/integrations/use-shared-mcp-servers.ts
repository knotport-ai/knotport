// The MCP servers every bot of a host shares, and which bots take each one: Settings › Connections and a
// bot's Connectors tab read and change the same list through here.
import { useCallback, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { botToolErrorMessage } from '@/components/bots/bot-tools-client'
import { changed as toolsChanged } from '@/components/bots/bot-tools-revision'
import { callBotRpc, type BotRef } from '@/lib/bot-hosts'
import { refreshBotHost } from '@/lib/bot-host-refresh'
import type { McpServerView } from '@/runtime/mcp-servers/mcp-servers-client'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { logMcpRead } from '../mcp-servers/use-mcp-read-failures'
import { useMcpServers, useStableMcpTarget } from '../mcp-servers/use-mcp-servers'
import { announceConnectionsChange } from './connections-changed'

type SharedServer = Pick<McpServerView, 'id' | 'name'>

const keyOf = (bot: BotRef, server: SharedServer): string => `${bot.id}:${server.id}`

export type SharedMcpServers = {
  /** Null until read, and for a host that keeps no list. */
  servers: readonly McpServerView[] | null
  error: string | null
  refreshing: boolean
  refresh: () => void
  isPending: (bot: BotRef, server: SharedServer) => boolean
  /** Turns one server on or off for one bot; the others keep theirs. */
  setForBot: (bot: BotRef, server: SharedServer, on: boolean) => Promise<void>
}

export function useSharedMcpServers(target: RuntimeClientTarget): SharedMcpServers {
  const { list, error, refreshing, refresh } = useMcpServers(
    useStableMcpTarget(target),
    false,
    logMcpRead
  )
  const [pending, setPending] = useState<ReadonlySet<string>>(() => new Set())
  const setForBot = useCallback(
    async (bot: BotRef, server: SharedServer, on: boolean): Promise<void> => {
      const key = keyOf(bot, server)
      setPending((current) => new Set(current).add(key))
      try {
        await callBotRpc(bot, 'bots.tools.setHostMcpServers', {
          botId: bot.id,
          enabled: on,
          serverId: server.id,
          serverName: server.name
        })
        // The bot's record says which servers it takes, so the switch follows it.
        await refreshBotHost(bot.hostId)
        toolsChanged()
        announceConnectionsChange()
      } catch (error) {
        toast.error(botToolErrorMessage(error))
      } finally {
        setPending((current) => new Set([...current].filter((entry) => entry !== key)))
      }
    },
    []
  )
  return useMemo(
    () => ({
      servers: list?.servers ?? null,
      error,
      refreshing,
      refresh,
      isPending: (bot, server) => pending.has(keyOf(bot, server)),
      setForBot
    }),
    [list, error, refreshing, refresh, pending, setForBot]
  )
}
