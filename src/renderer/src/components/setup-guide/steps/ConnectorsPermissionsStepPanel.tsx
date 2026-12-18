import React, { useEffect, useState } from 'react'
import { Settings2 } from 'lucide-react'
import { BotContextPermissionPills } from '@/components/bots/context-access/BotContextPermissionPills'
import { IntegrationGlyph } from '@/components/integrations/presentation/IntegrationIconBadge'
import { StatusBadge } from '@/components/ui/status-badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { botHostTarget } from '@/lib/bot-hosts'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { useAppStore } from '@/store/index'
import type {
  BotConnectorPermissionMode,
  ContextConnectionSummary,
  ContextConnectorId
} from '../../../../../shared/context-adapters/types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'

const PREVIEW_CONNECTORS: readonly { id: ContextConnectorId; displayName: string }[] = [
  { id: 'gmail', displayName: 'Gmail' },
  { id: 'github', displayName: 'GitHub' },
  { id: 'linear', displayName: 'Linear' },
  { id: 'slack', displayName: 'Slack' },
  { id: 'timneh', displayName: 'Timneh' }
]

function ConnectorGlyph({ id }: { id: ContextConnectorId }): React.JSX.Element {
  return <IntegrationGlyph id={id} className="size-3.5 shrink-0 text-muted-foreground" />
}

export function ConnectorsPermissionsStepPanel(): React.JSX.Element {
  const t = useTranslate()
  const closeModal = useAppStore((s) => s.closeModal)
  const openSettingsTarget = useAppStore((s) => s.openSettingsTarget)
  const openSettingsPage = useAppStore((s) => s.openSettingsPage)
  const [connections, setConnections] = useState<ContextConnectionSummary[]>([])
  const [previewMode, setPreviewMode] = useState<BotConnectorPermissionMode>('ask_on_write')

  useEffect(() => {
    if (typeof window.api?.runtime?.call !== 'function') {
      return
    }
    let cancelled = false
    void callRuntimeRpc<{ connections: ContextConnectionSummary[] }>(
      botHostTarget(LOCAL_EXECUTION_HOST_ID),
      'contextAdapters.listConnections',
      {}
    )
      .then((res) => {
        if (!cancelled) {
          setConnections(res.connections ?? [])
        }
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [])

  const openIntegrations = (): void => {
    closeModal()
    openSettingsTarget({ pane: 'integrations', repoId: null })
    openSettingsPage()
  }

  return (
    <div className="max-w-3xl space-y-5">
      <div className="rounded-settings-group bg-surface-inner p-3">
        <div className="mb-3 space-y-0.5">
          <h4 className="text-[13px] font-medium text-foreground">
            {t('settings.contextConnectors.title', 'Unified context connectors')}
          </h4>
          <p className="text-xs text-muted-foreground">
            {t(
              'quickTips.connectors.summary',
              'Connect once per profile so indexed items stay local in encrypted storage.'
            )}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {PREVIEW_CONNECTORS.map((connector) => {
            const connected = connections.some(
              (item) => item.connectorId === connector.id && item.status === 'connected'
            )
            return (
              <StatusBadge
                key={String(connector.id)}
                variant="wash"
                tone={connected ? 'success' : 'neutral'}
              >
                <ConnectorGlyph id={connector.id} />
                <span>{connector.displayName}</span>
                {connected ? (
                  <span className="text-2xs">
                    · {t('settings.contextConnectors.status.connected', 'Connected')}
                  </span>
                ) : null}
              </StatusBadge>
            )
          })}
        </div>
      </div>

      <div className="space-y-2.5 rounded-settings-group bg-surface-inner p-3">
        <div className="space-y-0.5">
          <h4 className="text-[13px] font-medium text-foreground">
            {t('quickTips.connectors.perBotTitle', 'Per-Bot permission pills')}
          </h4>
          <p className="text-xs text-muted-foreground">
            {t(
              'quickTips.connectors.perBotDescription',
              'Choose how much access each Bot gets in its right panel or settings:'
            )}
          </p>
        </div>
        <BotContextPermissionPills
          connectorName="GitHub"
          value={previewMode}
          onChange={setPreviewMode}
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" onClick={openIntegrations}>
          <Settings2 className="size-3.5" />
          {t('quickTips.connectors.openIntegrations', 'Open Integrations settings')}
        </Button>
      </div>
    </div>
  )
}
