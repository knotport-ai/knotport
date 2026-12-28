// A host with no servers anywhere: Add a server, or, on another host, copy this computer's list.
// Copying adds each URL and command again on that host; saved values and sign-ins stay behind.
import React from 'react'
import { RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { SkeletonText } from '@/components/ui/skeleton'
import { createAsyncCache, useCachedAsync } from '@/hooks/use-cached-async'
import { useTranslate } from '@/i18n/use-translate'
import { translateLocalExecutionHostLabel } from '@/runtime/hosts/display/execution-host-label'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { readMcpServerList } from '@/runtime/mcp-servers/mcp-servers-client'

const LOCAL: RuntimeClientTarget = { kind: 'local' }

// Ids of this computer's own servers, for the copy offer on another host.
const localServerIds = createAsyncCache<string[]>()

/** The line about an empty host and its buttons; `loading` holds its place until the list is read. */
export function McpEmptyHostLayout({
  hostName,
  loading = false,
  actions,
  note
}: {
  hostName: string
  loading?: boolean
  actions: React.ReactNode
  note?: string
}): React.JSX.Element {
  const t = useTranslate()
  const title = t('settings.mcpServers.empty.title', 'No MCP servers on {{host}}', {
    host: hostName
  })
  return (
    <div className="space-y-2 border-t border-settings-divider py-3.5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <p className="min-w-0 flex-1 text-sm text-badge-neutral">
          {loading ? <SkeletonText>{title}</SkeletonText> : title}
        </p>
        <div className="flex shrink-0 items-center gap-2">{actions}</div>
      </div>
      {note ? <p className="text-xs text-badge-neutral">{note}</p> : null}
    </div>
  )
}

export function McpEmptyHost({
  target,
  hostName,
  copying,
  refreshing,
  onAdd,
  onRefresh,
  onCopyFromLocal
}: {
  target: RuntimeClientTarget
  hostName: string
  copying: boolean
  refreshing: boolean
  onAdd: () => void
  onRefresh: () => void
  onCopyFromLocal: (localIds: readonly string[], localName: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const localName = translateLocalExecutionHostLabel(undefined, t)
  const remote = target.kind === 'environment'
  const { data: localIds = [] } = useCachedAsync(
    localServerIds,
    { host: 'local' },
    async () => {
      const list = await readMcpServerList(LOCAL)
      return list.servers.filter((server) => !server.plugin).map((server) => server.id)
    },
    // This computer without MCP servers on offers nothing to copy.
    { enabled: remote }
  )
  const canCopy = remote && localIds.length > 0

  return (
    <McpEmptyHostLayout
      hostName={hostName}
      note={
        canCopy
          ? t(
              'settings.mcpServers.empty.copyNote',
              'Copies addresses and commands from {{host}}. Saved keys and sign-ins aren’t copied.',
              { host: localName }
            )
          : undefined
      }
      actions={
        <>
          <Button
            variant="ghost"
            size="icon-sm"
            disabled={copying || refreshing}
            aria-label={t('settings.mcpServers.refresh', 'Refresh')}
            onClick={onRefresh}
          >
            <RefreshCw className={refreshing ? 'size-3.5 animate-spin' : 'size-3.5'} />
          </Button>
          <Button variant="secondary-pill" size="sm" disabled={copying} onClick={onAdd}>
            {t('settings.mcpServers.addServer', 'Add a server')}
          </Button>
          {canCopy ? (
            <Button
              size="sm"
              busy={copying}
              busyLabel={t('settings.mcpServers.empty.copying', 'Copying…')}
              onClick={() => onCopyFromLocal(localIds, localName)}
            >
              {t('settings.mcpServers.empty.copyFrom', 'Copy from {{host}}', { host: localName })}
            </Button>
          ) : null}
        </>
      }
    />
  )
}
