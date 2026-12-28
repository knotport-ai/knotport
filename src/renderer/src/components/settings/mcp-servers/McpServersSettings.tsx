// Settings › MCP servers on the picked host: its list, or one server's page. A host that doesn't serve
// MCP servers (an older Knotport, or one with them off) or is offline says so instead.
import React, { useCallback, useEffect } from 'react'
import { RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { createAsyncCache, useCachedState } from '@/hooks/use-cached-async'
import { useTranslate } from '@/i18n/use-translate'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { useSettingsHostLabel } from '../host-scope/use-host-setting'
import type { McpServerSubPage } from './mcp-server-sub-page'
import { McpServersPane } from './McpServersPane'
import { McpServerPage } from './McpServerPage'
import { McpServerPagePlaceholder, McpServersPlaceholder } from './McpServersPlaceholder'
import { useMcpCapabilityStatus, type McpCapabilityStatus } from './use-mcp-capability-status'

// What each host last answered, which stands while it is asked again.
const hostSupport = createAsyncCache<McpCapabilityStatus>()

export function McpServersSettings({
  target,
  subPage,
  onSubPage
}: {
  target: RuntimeClientTarget
  subPage: McpServerSubPage | null
  onSubPage: (page: McpServerSubPage | null) => void
}): React.JSX.Element {
  const t = useTranslate()
  const hostName = useSettingsHostLabel(target)
  const { status, retry } = useMcpCapabilityStatus(target)
  const [lastSupport, setLastSupport] = useCachedState<McpCapabilityStatus>(
    hostSupport,
    { host: getRuntimeTargetHostId(target) },
    'checking'
  )
  useEffect(() => {
    if (status !== 'checking') {
      setLastSupport(status)
    }
  }, [status, setLastSupport])
  const support = status === 'checking' ? lastSupport : status
  const subPageId = subPage?.id ?? null
  const host = target.kind === 'environment' ? target.environmentId : null
  const onTitle = useCallback(
    (title: string) => {
      if (subPageId) {
        onSubPage({ id: subPageId, title, host })
      }
    },
    [onSubPage, subPageId, host]
  )
  const back = useCallback(() => onSubPage(null), [onSubPage])

  if (support === 'checking') {
    return subPage ? <McpServerPagePlaceholder /> : <McpServersPlaceholder hostName={hostName} />
  }
  if (support === 'unreachable') {
    return (
      <div className="space-y-3 px-1" role="status">
        <p className="text-sm text-muted-foreground">
          {t(
            'settings.mcpServers.unreachable',
            'Can’t reach {{host}}. Check that it’s online and connected, then try again.',
            { host: hostName }
          )}
        </p>
        <div className="flex items-center gap-2">
          <Button variant="secondary-pill" size="sm" busy={status === 'checking'} onClick={retry}>
            <RefreshCw />
            {t('settings.mcpServers.retry', 'Retry')}
          </Button>
        </div>
      </div>
    )
  }
  if (support !== 'supported') {
    return (
      <div className="space-y-3 px-1" role="status">
        <p className="text-sm text-muted-foreground">
          {t('settings.mcpServers.unsupported', 'MCP servers aren’t available on {{host}}.', {
            host: hostName
          })}
        </p>
      </div>
    )
  }
  return subPage ? (
    <McpServerPage
      key={subPage.id}
      target={target}
      hostName={hostName}
      serverId={subPage.id}
      onTitle={onTitle}
      onBack={back}
    />
  ) : (
    <McpServersPane
      target={target}
      hostName={hostName}
      onOpenServer={(id, title) => onSubPage({ id, title, host })}
    />
  )
}
