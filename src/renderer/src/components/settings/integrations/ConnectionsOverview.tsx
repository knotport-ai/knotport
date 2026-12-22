// Settings › Connections above the Git hosts: what waits for the owner, then the accounts,
// identities, agents and MCP servers this computer shares.
import { useState } from 'react'
import { refreshBotCloudReads } from '@/components/bots/BotCloudSignInNotice'
import { useTranslate } from '@/i18n/use-translate'
import { readBots } from '@/lib/bot-catalog'
import type { BotIdentitiesAnswer } from '../../../../../shared/connections/connection-views'
import type { ContextConnectorId } from '../../../../../shared/context-adapters/types'
import type { SettingsHostScope } from '../host-scope/settings-host-scope'
import { mcpAgentLabel } from '../mcp-servers/mcp-server-words'
import { AttachAgentDialog } from './AttachAgentDialog'
import { BotIdentitiesGroup } from './BotIdentitiesGroup'
import { CloudAccountSwitchHint } from './CloudAccountSwitchHint'
import { ConnectionsNeedsYouGroup } from './ConnectionsNeedsYouGroup'
import { DiscoveredMcpGroup } from './DiscoveredMcpGroup'
import { ExternalAgentsGroup } from './ExternalAgentsGroup'
import { HostSharedAccountsGroup } from './HostSharedAccountsGroup'
import { INTEGRATION_SETTING_TARGET_IDS } from './integration-setting-targets'
import { POPULAR_AGENTS } from './popular-agents'
import { SharedMcpServersGroup } from './SharedMcpServersGroup'
import { useAccountUsage } from './use-account-usage'
import { useClaudeAccountSwitch, useKnotportAccountSwitch } from './use-cloud-account-switch-hint'
import { useConnectionsLiveSync } from './use-connections-live-sync'
import { useDiscoveredMcp } from './use-discovered-mcp'
import { useExternalAgents } from './use-external-agents'
import { useHostConnections } from './use-host-connections'
import { useHostRead } from './use-host-read'

const CLOUD_KINDS: ReadonlySet<string> = new Set(['slack', 'linear', 'github'])

function accountRowId(connectorId: string): string {
  switch (connectorId) {
    case 'github':
      return INTEGRATION_SETTING_TARGET_IDS.github
    case 'linear':
      return INTEGRATION_SETTING_TARGET_IDS.linear
    default:
      return INTEGRATION_SETTING_TARGET_IDS.google
  }
}

export function ConnectionsOverview({
  hostScope,
  connectorDetails,
  connectorNotes
}: {
  hostScope: SettingsHostScope
  connectorDetails?: Partial<Record<ContextConnectorId, React.ReactNode>>
  connectorNotes?: Partial<Record<ContextConnectorId, React.ReactNode>>
}): React.JSX.Element {
  const t = useTranslate()
  const remote = hostScope.target.kind === 'environment'
  useConnectionsLiveSync(hostScope)
  const host = useHostConnections(hostScope)
  const usage = useAccountUsage(hostScope)
  const agents = useExternalAgents(hostScope)
  const discovered = useDiscoveredMcp(hostScope)
  const identities = useHostRead<BotIdentitiesAnswer>(hostScope, 'bots.identities.list')
  // Undefined while no dialog shows; null asks which agent first.
  const [attaching, setAttaching] = useState<string | null>()

  const bots = identities.data ? (identities.data.bots ?? []) : null
  const cloudBots = (bots ?? []).filter((bot) =>
    bot.identities.some(({ kind }) => CLOUD_KINDS.has(kind))
  )
  const claudeSwitch = useClaudeAccountSwitch(
    !remote && (discovered.answer?.claudeCloud.length ?? 0) > 0
  )
  const knotportSwitch = useKnotportAccountSwitch(!remote && cloudBots.length > 0)
  const wakeBots = async (): Promise<void> => {
    const ids = new Set(cloudBots.map(({ botId }) => botId))
    await Promise.all(
      readBots()
        .filter((bot) => ids.has(bot.id))
        .map(refreshBotCloudReads)
    )
  }

  const attached = new Set(agents.clients?.map(({ agent }) => agent))
  const attachable =
    remote || agents.clients === null
      ? []
      : POPULAR_AGENTS.filter((agent) => !attached.has(agent)).map((agent) => ({
          agent,
          label: mcpAgentLabel(agent)
        }))
  const sharedConnectors = new Set(
    usage.usage.filter(({ accountId }) => accountId !== '').map(({ connectorId }) => connectorId)
  )

  return (
    <>
      {remote ? null : <ConnectionsNeedsYouGroup />}
      <HostSharedAccountsGroup
        host={host}
        usage={usage}
        attachable={attachable}
        connectorDetails={connectorDetails}
        connectorNotes={connectorNotes}
        onAttach={setAttaching}
      />
      <SharedMcpServersGroup hostScope={hostScope} />
      <BotIdentitiesGroup
        bots={bots}
        usage={usage.usage}
        hint={
          knotportSwitch ? (
            <CloudAccountSwitchHint
              switched={knotportSwitch}
              agent={
                cloudBots.length === 1
                  ? (cloudBots[0]?.name ?? '')
                  : t('settings.connections.switched.eachBot', 'each bot')
              }
              onWake={wakeBots}
            />
          ) : null
        }
      />
      <ExternalAgentsGroup agents={agents} remote={remote} onAttach={() => setAttaching(null)} />
      <DiscoveredMcpGroup
        discovered={discovered}
        remote={remote}
        sharedConnectors={sharedConnectors}
        hint={
          claudeSwitch ? (
            <CloudAccountSwitchHint switched={claudeSwitch} agent={mcpAgentLabel('claude')} />
          ) : null
        }
        onShowAccount={(connectorId) =>
          document
            .getElementById(accountRowId(connectorId))
            ?.scrollIntoView({ block: 'center', behavior: 'smooth' })
        }
      />
      <p className="text-settings-detail leading-5 text-badge-neutral">
        {t(
          'settings.connections.sameSetting',
          'What you connect here is on for every bot until you turn it off for one. A bot’s own Connectors tab shows the same accounts and servers, and a change in either place is the same setting.'
        )}
      </p>
      {host.dialog}
      {attaching !== undefined ? (
        <AttachAgentDialog
          agents={agents}
          initialAgent={attaching}
          onClose={() => setAttaching(undefined)}
        />
      ) : null}
    </>
  )
}
