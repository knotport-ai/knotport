import React, { useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { ComposioKeyControl } from '@/components/bots/composio/ComposioKeyControl'
import {
  useComposioEventsHolder,
  useComposioKey
} from '@/components/bots/composio/composio-key-client'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { selectExecutionHostDisplayLabel } from '@/runtime/hosts/display/execution-host-display-label'
import { useAppStore } from '@/store'
import { useAppStateValue } from '@/store/retained-views/app-state-view'
import type { ComposioKey } from '../../../../../shared/composio/composio-apps'
import {
  LOCAL_EXECUTION_HOST_ID,
  toRuntimeExecutionHostId,
  type ExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import { IntegrationIconBadge } from '../../integrations/presentation/IntegrationIconBadge'
import type { SettingsHostScope } from '../host-scope/settings-host-scope'
import { matchesSettingsSearch } from '../search/settings-search'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { SettingsGroupDisclosure } from '../section-layout/SettingsGroupDisclosure'
import {
  getAdvancedBridgesSearchEntries,
  INTEGRATION_SETTING_TARGET_IDS
} from './integrations-search'
import { RemoteMcpIntegrationCard } from './RemoteMcpIntegrationCard'

function hostScopeExecutionHostId(hostScope: SettingsHostScope): ExecutionHostId {
  return hostScope.target.kind === 'environment'
    ? toRuntimeExecutionHostId(hostScope.target.environmentId)
    : LOCAL_EXECUTION_HOST_ID
}

function ComposioStatusBadge({
  composioKey,
  available
}: {
  composioKey: ComposioKey | null
  available: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const ok = available && composioKey?.key === 'ok'
  const rejected = available && composioKey?.key === 'rejected'
  const label = !available
    ? t('components.integrations.statusUnavailable', 'Unavailable')
    : ok
      ? t('settings.contextConnectors.status.connected', 'Connected')
      : rejected
        ? t('settings.contextConnectors.status.needsReauth', 'Needs reconnect')
        : t('settings.integrations.composio.notConfigured', 'Not configured')

  const dotClass = ok
    ? 'bg-workspace-status-review'
    : rejected
      ? 'bg-destructive'
      : 'bg-muted-foreground/50'

  return (
    <Badge variant={ok ? 'dot' : 'compactMuted'} data-testid="composio-status-pill">
      <span className={cn('size-1.5 rounded-full', dotClass)} aria-hidden="true" />
      {label}
    </Badge>
  )
}

function ComposioApiKeyRow({
  hostScope,
  hostId,
  composioKey
}: {
  hostScope: SettingsHostScope
  hostId: ExecutionHostId
  composioKey: ComposioKey | null
}): React.JSX.Element {
  const t = useTranslate()
  const isLocal = hostScope.target.kind === 'local'
  const hostName = useAppStore((state) => selectExecutionHostDisplayLabel(state, hostId))
  const holder = useComposioEventsHolder(hostId)
  const holderName = useAppStore((state) =>
    holder ? selectExecutionHostDisplayLabel(state, holder) : null
  )

  const description = isLocal
    ? t(
        'settings.bots.composioKeyDescription',
        'One key for every bot on this computer, for the apps you connect at Composio. Your app sign-ins are held by Composio.'
      )
    : t(
        'settings.bots.composioKeyOnHost',
        'One key for every bot on {{host}}, for the apps you connect at Composio. Your app sign-ins are held by Composio.',
        { host: hostName }
      )

  return (
    <div
      id={INTEGRATION_SETTING_TARGET_IDS.composio}
      data-settings-row=""
      data-testid="composio-integration-row"
      className="scroll-mt-6 space-y-3 py-3"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <IntegrationIconBadge id="composio" />
          <div className="min-w-0 space-y-0.5">
            <p className="text-sm font-medium text-foreground">
              {t('settings.integrations.composio.title', 'Composio API key')}
            </p>
            <p className="text-xs text-muted-foreground">{description}</p>
          </div>
        </div>
        <ComposioStatusBadge composioKey={composioKey} available={hostScope.available} />
      </div>

      <div className="ml-11 space-y-2">
        {hostScope.available ? (
          <>
            <ComposioKeyControl hostId={hostId} />
            {holder === null ? null : (
              <p role="status" className="text-xs text-muted-foreground">
                {t(
                  'settings.bots.composioEventsElsewhere',
                  'Composio events for this key go to {{holder}}. Use a separate key on {{host}}.',
                  {
                    holder:
                      holderName ??
                      t('settings.bots.composioEventsAnotherComputer', 'another computer'),
                    host: hostName
                  }
                )}
              </p>
            )}
          </>
        ) : (
          <p className="text-xs text-muted-foreground">
            {t(
              'settings.integrations.composio.hostUnavailable',
              'Connect this host to manage its Composio API key.'
            )}
          </p>
        )}
      </div>
    </div>
  )
}

function AdvancedBridgesContent({
  hostScope,
  hostId,
  composioKey
}: {
  hostScope: SettingsHostScope
  hostId: ExecutionHostId
  composioKey: ComposioKey | null
}): React.JSX.Element {
  const t = useTranslate()
  const query = useAppStateValue((state) => state.settingsSearchQuery)
  const searchMatched =
    query.trim() !== '' && matchesSettingsSearch(query, getAdvancedBridgesSearchEntries())
  const composioConfigured =
    hostScope.available && (composioKey?.key === 'ok' || composioKey?.key === 'rejected')

  const [userChoice, setUserChoice] = useState<boolean | null>(null)
  const open = userChoice ?? composioConfigured

  return (
    <SettingsGroup id={INTEGRATION_SETTING_TARGET_IDS.advancedBridges}>
      <SettingsGroupDisclosure
        label={t('settings.integrations.advancedBridges.title', 'Advanced bridges')}
        summary={t(
          'settings.integrations.advancedBridges.summary',
          'Remote MCP Server (ChatGPT / Claude) and Composio API key.'
        )}
        open={open}
        onOpenChange={setUserChoice}
        forceOpen={searchMatched}
        flush
      >
        <div className="divide-y divide-settings-divider border-t border-settings-divider">
          <RemoteMcpIntegrationCard embedded />
          <ComposioApiKeyRow hostScope={hostScope} hostId={hostId} composioKey={composioKey} />
        </div>
      </SettingsGroupDisclosure>
    </SettingsGroup>
  )
}

function AvailableHostAdvancedBridges({
  hostScope,
  hostId
}: {
  hostScope: SettingsHostScope
  hostId: ExecutionHostId
}): React.JSX.Element {
  const composioKey = useComposioKey(hostId)
  return <AdvancedBridgesContent hostScope={hostScope} hostId={hostId} composioKey={composioKey} />
}

/** Layer 3 of Settings -> Integrations: collapsed by default unless opened, configured, or matched by search. */
export function AdvancedBridgesSection({
  hostScope
}: {
  hostScope: SettingsHostScope
}): React.JSX.Element {
  const hostId = hostScopeExecutionHostId(hostScope)
  if (!hostScope.available) {
    return <AdvancedBridgesContent hostScope={hostScope} hostId={hostId} composioKey={null} />
  }
  return <AvailableHostAdvancedBridges hostScope={hostScope} hostId={hostId} />
}
