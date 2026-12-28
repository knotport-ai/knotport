// The MCP servers the agents on this computer already have. Knotport reads their files and never
// writes them; sharing one goes through Knotport's own list and the grant table.
import { RefreshCw } from 'lucide-react'
import { DuotonePlug } from '@/components/icons/duotone-icons'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/EmptyState'
import { NoticeSlot } from '@/components/ui/notice-slot'
import { Skeleton } from '@/components/ui/skeleton'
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
  // A scan that couldn't read some agents' files doesn't know they have none: its sentence says so instead.
  const empty =
    answer?.servers.length === 0 &&
    answer.claudeCloud.length === 0 &&
    answer.unreadable.length === 0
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
      ) : answer === null ? (
        <div
          role="status"
          aria-label={t(
            'emptyState.settings.loadingDiscoveredMcp',
            'Scanning for local MCP servers'
          )}
          className="space-y-2 py-2"
        >
          <Skeleton shape="control" className="h-10 w-full" />
          <Skeleton shape="control" className="h-10 w-full" />
        </div>
      ) : (
        <>
          {hint}
          {/* A refused Rescan or refresh keeps the last scan and says so once. */}
          <NoticeSlot open={failed}>
            <p data-settings-row="" role="status" className="py-2.5 text-xs text-muted-foreground">
              {t(
                'emptyState.settings.mcpRefreshFailed',
                'Couldn’t refresh MCP servers. Showing the last read.'
              )}
            </p>
          </NoticeSlot>
          {answer.unreadable.length ? (
            <p data-settings-row="" className="py-3 text-sm text-badge-neutral">
              {t(
                'settings.connections.discovered.unreadable',
                'Knotport couldn’t read the MCP settings of {{agents}}, so their servers are missing here.',
                { agents: mcpAgentNames(answer.unreadable, locale) }
              )}
            </p>
          ) : null}
          {empty ? (
            <div className="py-2">
              <EmptyState
                size="card"
                kind="first-use"
                picture={<DuotonePlug size={22} />}
                title={t('emptyState.settings.noDiscoveredMcp', 'No MCP servers found yet')}
              />
            </div>
          ) : null}
          {answer.servers.map((server) => (
            <DiscoveredMcpRow
              key={server.key}
              server={server}
              sharing={sharingKey === server.key}
              onShare={(target, on) => discovered.share(server.key, target, on)}
            />
          ))}
          {answer.claudeCloud.map((name) => {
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
