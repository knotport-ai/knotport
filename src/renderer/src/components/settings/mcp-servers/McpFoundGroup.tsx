// Settings › MCP servers › In your agents: servers set up inside an agent, each with Move to Knotport. On a
// first run it says how many it found and offers to move them all. When looking for them failed with none
// of them known, it holds the place the placeholder gave it, with the failure where its bars stood.
import React from 'react'
import { Button } from '@/components/ui/button'
import { SkeletonLine } from '@/components/ui/skeleton'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { isLocalDesktopHost } from '@/app-shell/platform/web-client-location'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import {
  mcpMoveRemovesFrom,
  type DiscoveredMcpServer
} from '../../../../../shared/mcp-servers/mcp-servers'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { mcpAgentNames } from './mcp-server-words'
import { McpDiscoveredRow } from './McpServerRows'
import { McpPlaceholderRows } from './McpServersPlaceholder'
import { McpRowsFailed } from './McpServersFailed'

export function McpFoundGroup({
  target,
  discovered,
  firstRun,
  held,
  moving,
  onMove,
  onCopy
}: {
  target: RuntimeClientTarget
  discovered: readonly DiscoveredMcpServer[]
  firstRun: boolean
  /** The bars the placeholder held, while the failed look leaves none of the servers known. */
  held: { count: number; title: string; busy: boolean; onRetry: () => void } | null
  moving: ReadonlySet<string>
  onMove: (servers: readonly DiscoveredMcpServer[]) => void
  onCopy: (server: DiscoveredMcpServer) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const locale = useIntlLocale()
  const title = t('settings.mcpServers.found.title', 'In your agents')
  const moveAllLabel = t('settings.mcpServers.found.moveAll', 'Move all to Knotport')
  if (held) {
    // Held as the placeholder held it, down to the summary line and Move all it gave a first run.
    return (
      <SettingsGroup
        title={title}
        description={firstRun ? <SkeletonLine width={224} className="invisible" /> : undefined}
        action={
          firstRun && held.count > 1 ? (
            <span className="invisible contents">
              <Button variant="secondary-pill" size="sm" disabled>
                {moveAllLabel}
              </Button>
            </span>
          ) : undefined
        }
      >
        <McpRowsFailed
          bars={<McpPlaceholderRows count={held.count} group="found" />}
          title={held.title}
          retry={{ busy: held.busy, onRetry: held.onRetry }}
        />
      </SettingsGroup>
    )
  }
  if (discovered.length === 0) {
    return null
  }
  const movable = discovered.filter(
    (server) => server.movable && mcpMoveRemovesFrom(server).length > 0
  )
  const foundAgents = mcpAgentNames(
    [...new Set(discovered.flatMap((server) => server.agents))],
    locale
  )
  const canOpenLocalFile = target.kind === 'local' && isLocalDesktopHost()
  return (
    <SettingsGroup
      title={title}
      description={
        firstRun
          ? t('settings.mcpServers.found.summary', 'Found {{count}} servers in {{agents}}', {
              count: discovered.length,
              agents: foundAgents,
              defaultValue_one: 'Found {{count}} server in {{agents}}'
            })
          : undefined
      }
      action={
        firstRun && movable.length > 1 ? (
          <Button
            variant="secondary-pill"
            size="sm"
            disabled={moving.size > 0}
            onClick={() => onMove(movable)}
          >
            {moveAllLabel}
          </Button>
        ) : undefined
      }
    >
      {discovered.map((server) => (
        <McpDiscoveredRow
          key={server.key}
          server={server}
          busy={moving.has(server.key)}
          onMove={() => onMove([server])}
          onCopy={() => onCopy(server)}
          onOpenFile={
            canOpenLocalFile
              ? (path) => void window.api.shell.openFilePath(path, getRuntimeTargetHostId(target))
              : undefined
          }
        />
      ))}
    </SettingsGroup>
  )
}
