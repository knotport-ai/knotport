// Adding an MCP server from a bot: it joins the computer's shared list, so every bot can use it, and is
// on for the bot it was added from whatever that bot starts with.
import { useBotHostHas } from '@/lib/bot-host-status'
import { botTarget } from '@/lib/bot-hosts'
import type { Bot } from '../../../../../shared/bot-types'
import { botTakesMcpServer } from '../../../../../shared/bots/bot-mcp-servers'
import { MCP_SERVERS_RUNTIME_CAPABILITY } from '../../../../../shared/mcp-servers/mcp-servers-capability'
import {
  useSharedMcpServerDialogs,
  type SharedMcpAdd
} from '../../settings/integrations/SharedMcpServerDialogs'
import { useSharedMcpServers } from '../../settings/integrations/use-shared-mcp-servers'

/** False for a teammate's view of a bot, and for a host too old to keep a list: a server added there is
 *  the bot's own. */
export function useAddsSharedMcp(bot: Bot): boolean {
  const kept = useBotHostHas(bot.hostId, MCP_SERVERS_RUNTIME_CAPABILITY)
  return kept && !bot.shareViewer
}

export function SharedMcpAddFlow({
  bot,
  start,
  onClose
}: {
  bot: Bot
  start: SharedMcpAdd
  onClose: () => void
}): React.JSX.Element {
  const target = botTarget(bot)
  const { servers, setForBot } = useSharedMcpServers(target)
  const { dialogs } = useSharedMcpServerDialogs({
    target,
    servers,
    start,
    onClosed: onClose,
    onAdded: (added) => {
      for (const server of added) {
        if (!botTakesMcpServer(bot, server.name)) {
          void setForBot(bot, server, true)
        }
      }
    }
  })
  return dialogs
}
