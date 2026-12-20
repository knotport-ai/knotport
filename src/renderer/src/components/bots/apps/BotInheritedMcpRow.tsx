import { Server } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { botToolTitle } from '../../../../../shared/bots/bot-tool-labels'
import type { BotInheritedTool } from '../../../../../shared/bot-tools'
import type { Bot } from '../../../../../shared/bot-types'
import { ConnectorFacts } from '../BotConnectorManagement'
import { BotConnectorRowFrame } from '../BotConnectorRow'
import { botAgentLabel } from '../bot-presentation'
import { useBotComputerLabel } from '../use-bot-host-label'

export function BotInheritedMcpRow({
  bot,
  tool
}: {
  bot: Bot
  tool?: BotInheritedTool
}): React.JSX.Element {
  const t = useTranslate()
  const computer = useBotComputerLabel(bot.hostId)
  const health = t('bots.connector.mcp.healthUnknown', 'Health unconfirmed')
  const inherited = tool?.plugin
    ? t('bots.connector.mcp.inheritedPlugin', 'Inherited from a {{agent}} plugin', {
        agent: botAgentLabel(bot.agent)
      })
    : tool
      ? t('bots.connector.mcp.inheritedAgent', 'Inherited from {{agent}}', {
          agent: botAgentLabel(bot.agent)
        })
      : t('bots.connector.mcp.inheritedHost', 'Inherited from the bot’s host')
  return (
    <BotConnectorRowFrame
      icon={<Server className="size-4" />}
      name={tool ? botToolTitle(tool.name) : t('settings.bots.tools.hostMcp', 'Your MCP servers')}
      description={inherited}
      status={{ tone: 'neutral', label: health }}
      detail={{
        connection: (
          <ConnectorFacts
            rows={[
              { label: t('bots.connector.mcp.configuration', 'Configuration'), value: inherited },
              {
                label: t('bots.connector.mcp.executionHost', 'Runs on'),
                value: computer ?? t('bots.connector.management.thisComputer', 'This computer')
              }
            ]}
          />
        ),
        access: (
          <p className="text-xs leading-5 text-muted-foreground">
            {t(
              'bots.connector.mcp.inheritedAccess',
              'The bot’s runtime loads this configuration when it starts a session.'
            )}
          </p>
        ),
        actions: (
          <p className="text-xs leading-5 text-muted-foreground">
            {t(
              'bots.connector.mcp.inheritedActions',
              'To make changes, edit the configuration where this server is defined.'
            )}
          </p>
        )
      }}
    >
      {null}
    </BotConnectorRowFrame>
  )
}
