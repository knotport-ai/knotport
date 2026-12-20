import { useContext, useState, useEffect } from 'react'
import { Plug } from 'lucide-react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { refreshBotHost } from '@/lib/bot-catalog'
import { botTarget, callBotRpc } from '@/lib/bot-hosts'
import { useMcpServers, useStableMcpTarget } from '../settings/mcp-servers/use-mcp-servers'
import {
  McpServerSignInDialog,
  type McpSignInServer
} from '../settings/mcp-servers/McpServerSignInDialog'
import { openMcpServersSettings } from '../settings/navigation/open-mcp-servers-settings'
import { useSettingsHostLabel } from '../settings/host-scope/use-host-setting'
import { botToolErrorMessage } from '../bots/bot-tools-client'
import { changed } from '../bots/bot-tools-revision'
import { normalizeMcpAgentId, type McpServer } from '../../../../shared/mcp-servers/mcp-servers'
import type { Bot } from '../../../../shared/bot-types'
import { CompactConnectorCard } from './ConnectorConsentDialog'
import { NativeChatCardStatus } from './NativeChatCardFrame'
import { NativeChatBotKickoffContext } from './native-chat-bot-kickoff-view'
import { useNativeChatOffer } from './NativeChatOfferActions'
import { mcpConnected } from './connector-offer-readiness'

function granted(bot: Bot, server: McpServer): boolean {
  return bot.allowedMcpServers?.includes(server.name) ?? bot.hostMcpServers === true
}

export function NativeChatMcpOfferCard({
  bot,
  serverId,
  onReady,
  messageId,
  fallback
}: {
  bot: Bot
  onReady?: ((ready: boolean) => void) | undefined
  serverId: string
  messageId: string
  fallback: string
}): React.JSX.Element {
  const t = useTranslate()
  const target = useStableMcpTarget(botTarget(bot))
  const hostName = useSettingsHostLabel(target)
  const { list, reload } = useMcpServers(target)
  const server = list?.servers.find((entry) => entry.id === serverId)
  const [signing, setSigning] = useState<McpSignInServer | null>(null)
  const [busy, setBusy] = useState(false)
  const [ready, setReady] = useState(false)
  const chat = useContext(NativeChatBotKickoffContext)
  const sessionId = chat?.sessionId
  const answering = useNativeChatOffer(bot.id, messageId)
  useEffect(() => {
    if (!sessionId || !server || !granted(bot, server)) {
      onReady?.(false)
      return
    }
    let live = true
    const check = () =>
      void mcpConnected(bot, sessionId, serverId).then((ok) => {
        if (live) {
          setReady(ok)
          onReady?.(ok)
        }
      })
    check()
    window.addEventListener('focus', check)
    return () => {
      live = false
      window.removeEventListener('focus', check)
    }
  }, [sessionId, server, bot, serverId, onReady])
  if (!server) {
    return <p>{fallback}</p>
  }
  const agent = normalizeMcpAgentId(bot.agent)
  const blocked =
    server.agentsOff.includes(agent) || !server.workspaces.later || !!list?.agentProblems?.[agent]
  const needsSignIn = server.signIn && server.signIn.state !== 'signed-in'
  const enabled = granted(bot, server) && !blocked && !needsSignIn
  const connect = async () => {
    if (blocked) {
      openMcpServersSettings(target, serverId)
      return
    }
    setBusy(true)
    try {
      await callBotRpc(bot, 'bots.tools.setHostMcpServers', {
        botId: bot.id,
        enabled: true,
        serverId,
        serverName: server.name
      })
      changed()
      if (needsSignIn) {
        setSigning(server)
      }
      await refreshBotHost(bot.hostId)
      reload()
    } catch (error) {
      toast.error(botToolErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }
  return (
    <CompactConnectorCard
      service={server.name}
      detail="MCP"
      botName={bot.name}
      icon={<Plug className="m-1 size-6 shrink-0" />}
      unlocks={t(
        'connectorConsent.mcp',
        'Allow this bot to use the tools and sign-in of this managed MCP server.'
      )}
      control={t('connectorConsent.tools', 'Manage app access anytime in the bot’s Tools.')}
      action={enabled ? undefined : { run: () => void connect(), disabled: busy }}
      answering={enabled ? undefined : answering}
      status={
        enabled && ready ? (
          <NativeChatCardStatus tone="success">
            {t('components.native-chat.connectorOffer.connected', 'Connected')}
          </NativeChatCardStatus>
        ) : null
      }
    >
      {enabled && !ready && (
        <button
          type="button"
          onClick={reload}
          className="rounded-full bg-foreground/5 py-2 text-sm font-medium hover:bg-foreground/10"
        >
          {t('bots.toolApp.checkAgain', 'Check again')}
        </button>
      )}
      {(!ready || !enabled) && (
        <p className="text-xs text-muted-foreground">
          {t(
            'connectorConsent.restart',
            'Check MCP Servers in Settings, then reconnect in /mcp or restart the chat.'
          )}
        </p>
      )}
      <McpServerSignInDialog
        target={target}
        hostName={hostName}
        server={signing}
        onClose={() => {
          setSigning(null)
          reload()
        }}
      />
    </CompactConnectorCard>
  )
}
