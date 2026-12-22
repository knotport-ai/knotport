// The MCP servers the agents on this computer already have. Knotport reads their files and never
// writes them; sharing one goes through Knotport's own list and the grant table.
import { RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { hubCollisions } from '../../../../../shared/mcp-hub/hub-collision-rules'
import { mcpAgentNames } from '../mcp-servers/mcp-server-words'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { ConnectionsUnavailable } from './ConnectionsUnavailable'
import { ClaudeCloudRow, DiscoveredMcpRow } from './DiscoveredMcpRow'
import { INTEGRATION_SETTING_TARGET_IDS } from './integration-setting-targets'
import type { DiscoveredMcpState } from './use-discovered-mcp'

export function DiscoveredMcpGroup({
  discovered,
  remote = false,
  sharedConnectors,
  hint,
  onShowAccount
}: {
  discovered: DiscoveredMcpState
  remote?: boolean
  /** Services this computer has an account for. */
  sharedConnectors: ReadonlySet<string>
  hint?: React.ReactNode
  onShowAccount: (connectorId: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const { answer, failed, scanning, sharingKey } = discovered
  const sharedFor = (cloudName: string): string | undefined =>
    Object.keys(hubCollisions([], [cloudName])).find((group) => sharedConnectors.has(group))
  const empty = answer?.servers.length === 0 && answer.claudeCloud.length === 0
  return (
    <SettingsGroup
      id={INTEGRATION_SETTING_TARGET_IDS.discoveredMcp}
      wrapAction
      title={t('settings.connections.discovered.title', 'Discovered local MCP servers')}
      description={t(
        'settings.connections.discovered.description',
        'Found in your agents’ own settings. Knotport reads these files and never changes them. Sharing one adds a copy to the shared MCP servers above, for every bot.'
      )}
      action={
        remote ? undefined : (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="-mr-1.5"
            disabled={scanning}
            onClick={discovered.rescan}
          >
            <RefreshCw className={cn('size-3', scanning && 'animate-spin')} />
            {t('settings.connections.discovered.rescan', 'Rescan')}
          </Button>
        )
      }
    >
      {remote || (failed && answer === null) ? (
        <ConnectionsUnavailable remote={remote} />
      ) : (
        <>
          {hint}
          {answer?.unreadable.length ? (
            <p data-settings-row="" className="py-3 text-sm text-badge-neutral">
              {t(
                'settings.connections.discovered.unreadable',
                'Knotport couldn’t read the MCP settings of {{agents}}, so their servers are missing here.',
                { agents: mcpAgentNames(answer.unreadable, locale) }
              )}
            </p>
          ) : null}
          {empty ? (
            <p data-settings-row="" className="content-center py-3.5 text-sm text-badge-neutral">
              {t(
                'settings.connections.discovered.empty',
                'No MCP servers found in your agents’ settings.'
              )}
            </p>
          ) : null}
          {answer?.servers.map((server) => (
            <DiscoveredMcpRow
              key={server.key}
              server={server}
              sharing={sharingKey === server.key}
              onShare={(target, on) => discovered.share(server.key, target, on)}
            />
          ))}
          {answer?.claudeCloud.map((name) => {
            const connectorId = sharedFor(name)
            return (
              <ClaudeCloudRow
                key={name}
                name={name}
                {...(connectorId ? { onUseShared: () => onShowAccount(connectorId) } : {})}
              />
            )
          })}
        </>
      )}
    </SettingsGroup>
  )
}
