// Repository settings' MCP block: the host's MCP servers for this repo where the repo's host serves
// them (`mcp-servers.v1`), else the read-only MCP configs it shows today.
import React from 'react'
import { RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { ipcOrRuntimeTargetForHostId } from '@/runtime/rpc/targets/runtime-client-target'
import {
  getRepoExecutionHostId,
  parseExecutionHostId
} from '../../../../../../shared/execution-host/execution-host'
import { isFolderRepo } from '../../../../../../shared/repository/repo-kind'
import type { Repo } from '../../../../../../shared/repository/repo-types'
import { SettingsGroup, SettingsGroupSubsection } from '../../section-layout/SettingsGroup'
import { useSettingsHostLabel } from '../../host-scope/use-host-setting'
import { useMcpCapabilityStatus } from '../../mcp-servers/use-mcp-capability-status'
import { McpConfigSection } from './McpConfigSection'
import { McpRepoServersPlaceholder } from './McpRepoServersPlaceholder'
import { McpRepoServersSection } from './McpRepoServersSection'

export function RepositoryMcpSection({ repo }: { repo: Repo }): React.JSX.Element {
  const t = useTranslate()
  // A repo on a legacy SSH relay or nested SSH connection drops host MCP servers at launch, so it
  // shows file-level MCP configs instead of host switches.
  const owner = getRepoExecutionHostId(repo)
  const target =
    repo.connectionId || parseExecutionHostId(owner)?.kind === 'ssh'
      ? null
      : ipcOrRuntimeTargetForHostId(owner)
  const { status: support, retry } = useMcpCapabilityStatus(target)
  const hostName = useSettingsHostLabel(target ?? { kind: 'local' })

  if (target && support === 'checking') {
    return (
      <SettingsGroup
        title={t('settings.mcpServers.title', 'MCP servers')}
        description={t(
          'settings.mcpServers.repo.inheritedDescription',
          'Inherits global MCP servers enabled for all workspaces on {{host}}. Toggle a server below to override it here.',
          { host: hostName }
        )}
      >
        <SettingsGroupSubsection
          title={
            isFolderRepo(repo)
              ? t('settings.mcpServers.folder.on', 'On in this folder')
              : t('settings.mcpServers.repo.on', 'On in this repo')
          }
        >
          <McpRepoServersPlaceholder />
        </SettingsGroupSubsection>
      </SettingsGroup>
    )
  }
  if (target && support === 'unreachable') {
    return (
      <SettingsGroup title={t('settings.mcpServers.title', 'MCP servers')}>
        <div
          data-settings-row=""
          className="flex flex-wrap items-center justify-between gap-3 py-3"
          role="status"
        >
          <p className="min-w-0 flex-1 text-sm text-muted-foreground">
            {t(
              'settings.mcpServers.unreachable',
              'Can’t reach {{host}}. Check that it’s online and connected, then try again.',
              { host: hostName }
            )}
          </p>
          <Button variant="outline" size="sm" onClick={retry}>
            <RefreshCw />
            {t('settings.mcpServers.retry', 'Retry')}
          </Button>
        </div>
      </SettingsGroup>
    )
  }
  return target && support === 'supported' ? (
    <McpRepoServersSection repo={repo} target={target} />
  ) : (
    <McpConfigSection repo={repo} />
  )
}
