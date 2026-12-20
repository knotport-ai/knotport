import { readMcpHostList } from '../../../mcp-servers/mcp-host-list'
import { SHARE_BY_BOT } from '../../../../shared/bots/bot-share-rpc-methods'
// bots.tools.setHostMcpServers: whether a bot's sessions also take its host's MCP server list. The
// choice lives on the bot's record, which the bot can't write (its home folder it can), and only a
// person sets it from Knotport or a phone: the transport names the caller, and any agent's `knotport` CLI
// is refused whatever it claims, so a bot never grants itself the user's servers and sign-ins.
import { BotToolsSetHostMcpServers } from '../../../../shared/rpc-contract/bots-tools-params'
import { botHomeFolder } from '../../../bots/bot-home'
import { advanceBotToolsEpoch } from '../../../bots/bot-tools-revision'
import { botToolRelay } from '../../../bots/tool-relay/bot-tool-relay'
import { defineMethod, InvalidArgumentError } from '../core'
import { isAgentRpcCaller } from '../callers/rpc-caller-identity'
import { targetBot } from './bots-tools-target'

export const BOT_TOOLS_HOST_MCP_METHODS = [
  defineMethod({
    name: 'bots.tools.setHostMcpServers',
    permission: 'workspace',
    share: SHARE_BY_BOT,
    params: BotToolsSetHostMcpServers,
    handler: async (params, context) => {
      if (!context.caller || isAgentRpcCaller(context.caller)) {
        throw new InvalidArgumentError('Change which servers a bot gets in Knotport.')
      }
      const target = targetBot(params, context)
      const name = params.serverName
      if (params.serverId) {
        const server = (await readMcpHostList()).servers.find((s) => s.id === params.serverId)
        if (!server || server.name !== name) {
          throw new InvalidArgumentError(
            'The MCP server changed. Review its settings and try again.'
          )
        }
      }
      let changed = false
      const bot = await context.runtime.bots.update(target.id, (current) => {
        if (name && params.serverId) {
          // A single-server grant never turns on the host-wide switch.
          if (
            current.allowedMcpServers?.includes(name) ||
            (!current.allowedMcpServers && current.hostMcpServers)
          ) {
            return {}
          }
          if ((current.allowedMcpServers?.length ?? 0) >= 100) {
            throw new InvalidArgumentError('The bot has reached its MCP server limit.')
          }
          changed = true
          return { allowedMcpServers: [...(current.allowedMcpServers ?? []), name] }
        }
        changed =
          !!current.allowedMcpServers || (current.hostMcpServers === true) !== params.enabled
        return { hostMcpServers: params.enabled ? true : undefined, allowedMcpServers: undefined }
      })
      // A tools change: the bot's running chats relaunch with it on their next turn.
      if (changed) {
        const home = botHomeFolder(bot)
        advanceBotToolsEpoch(home)
        if (!params.enabled) {
          await botToolRelay.revokeHostMcp(bot.id, home)
        }
      }
      return {
        hostMcpServers: bot.allowedMcpServers
          ? bot.allowedMcpServers.length > 0
          : bot.hostMcpServers === true
      }
    }
  })
]
