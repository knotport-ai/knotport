import type { ComponentProps } from 'react'
import {
  getKnotportdSshDeployment,
  type PublicKnownRuntimeEnvironment
} from '../../../../../../shared/remote-runtime/host-catalog/runtime-environments'
import type { ManagedKnotportdPreloadApi } from '../../../../../../preload/api/runtime/managed-knotportd-api'
import type { RemoteServerUpdateEntry } from '../../../../../../shared/remote-runtime/host-updates/remote-server-update-coordinator'
import type { UpdateCheckOptions } from '../../../../../../shared/updater/update-status-types'
import { useTranslate } from '@/i18n/use-translate'
import { duplicatePairedServerNames } from '@/lib/workspace/ownership/duplicate-paired-servers'
import { Button } from '../../../ui/button'
import { EmptyState } from '../../../ui/EmptyState'
import { NoticeSlot } from '../../../ui/notice-slot'
import { Skeleton } from '../../../ui/skeleton'
import { DuotoneAlertTriangle } from '@/components/icons/duotone-icons'
import { migrationPhaseLabel } from '../managed-servers/managed-server-copy'
import type { RuntimeHostDetails } from '../catalog/runtime-environment-host-details'
import { RuntimeServerRow } from './runtime-server-row'
import { ServerListRow } from '../../host-rows/ServerListRow'
import type { ManagedServerCatalog } from '../managed-servers/use-managed-server-catalog'
import { useManagedServerLifecycle } from '../managed-servers/use-managed-server-lifecycle'

type RowProps = ComponentProps<typeof RuntimeServerRow>

function ManagedRuntimeServerRow({
  api,
  onChanged,
  ...props
}: Omit<RowProps, 'managed'> & {
  api: ManagedKnotportdPreloadApi
  onChanged: () => void
}): React.JSX.Element {
  const lifecycle = useManagedServerLifecycle({ api, environment: props.environment, onChanged })
  return <RuntimeServerRow {...props} managed={lifecycle} onChanged={onChanged} />
}

type RuntimeServerListProps = {
  environments: PublicKnownRuntimeEnvironment[]
  loading?: boolean
  loadFailed?: boolean
  /** False when the list on screen is older than the newest answer, so none listed isn't none added. */
  listKnown?: boolean
  onRetryLoad?: () => void
  detailsByEnvironmentId: Record<string, RuntimeHostDetails>
  activeRuntimeEnvironmentId: string | null | undefined
  remoteServerUpdates: Map<string, RemoteServerUpdateEntry>
  remoteServerUpdatesRunning: boolean
  connectingId: string | null
  switchingValue: string | null
  disconnectingId: string | null
  removingId: string | null
  isBusy: boolean
  managedCatalog: ManagedServerCatalog
  onConnect: (environment: PublicKnownRuntimeEnvironment) => void
  onDisconnect: (environment: PublicKnownRuntimeEnvironment) => void
  onRemove: (environment: PublicKnownRuntimeEnvironment) => void
  onMakeDefault: (
    environment: PublicKnownRuntimeEnvironment,
    trigger: HTMLButtonElement | null
  ) => void
  onMakeLocalDefault?: (trigger: HTMLButtonElement | null) => void
  onCheckForUpdates: (options: UpdateCheckOptions, trigger: HTMLButtonElement | null) => void
  onRecheck: () => void
  rechecking: boolean
  onChanged: () => void
}

export function RuntimeServerList({
  environments,
  loading = false,
  loadFailed = false,
  listKnown = true,
  onRetryLoad,
  detailsByEnvironmentId,
  activeRuntimeEnvironmentId,
  remoteServerUpdates,
  remoteServerUpdatesRunning,
  connectingId,
  switchingValue,
  disconnectingId,
  removingId,
  isBusy,
  managedCatalog,
  onConnect,
  onDisconnect,
  onRemove,
  onMakeDefault,
  onMakeLocalDefault,
  onCheckForUpdates,
  onRecheck,
  rechecking,
  onChanged
}: RuntimeServerListProps): React.JSX.Element {
  const t = useTranslate()
  const { api, pending, targets, resumingId, resume, reload } = managedCatalog

  if (loadFailed && environments.length === 0 && pending.length === 0) {
    return (
      <EmptyState
        size="card"
        kind="failed"
        picture={<DuotoneAlertTriangle size={22} />}
        title={t('emptyState.servers.loadFailed', 'Couldn’t load servers')}
        primaryAction={
          onRetryLoad
            ? {
                label: t('emptyState.retry', 'Try again'),
                retry: true,
                busy: loading,
                onClick: onRetryLoad
              }
            : undefined
        }
      />
    )
  }

  if (loading && environments.length === 0 && pending.length === 0) {
    return (
      <div
        className="space-y-2 py-1"
        role="status"
        aria-busy="true"
        aria-label={t('emptyState.servers.loading', 'Loading servers')}
      >
        <Skeleton shape="panel" className="h-11 w-full" />
        <Skeleton shape="panel" className="h-11 w-full" />
      </div>
    )
  }

  if (environments.length === 0 && pending.length === 0) {
    // The Servers caption above already holds Add server, so the empty list is one quiet line. While the
    // unfinished moves are unknown (still being read, or refused) the list can't be called empty: the line
    // keeps its place unseen and unsaid. It is said once a read shows it true. Nor while the list is older
    // than the newest answer.
    const held = !managedCatalog.known || !listKnown
    return (
      <div
        aria-hidden={held || undefined}
        inert={held || undefined}
        className={held ? 'invisible' : undefined}
      >
        <EmptyState
          key={held ? 'held' : 'said'}
          size="row"
          kind="first-use"
          announce={!held}
          title={t('emptyState.servers.empty', 'No servers yet')}
        />
      </div>
    )
  }

  const firstManagedId = environments.find((environment) =>
    getKnotportdSshDeployment(environment)
  )?.id
  return (
    <div>
      <div
        data-settings-section={firstManagedId ? undefined : 'managed-servers'}
        className="divide-y divide-settings-divider overflow-hidden rounded-settings-group border border-border bg-settings-surface"
      >
        {environments.map((environment) => {
          const rowProps = {
            environment,
            duplicateOfNames: duplicatePairedServerNames(environments, environment.id),
            details: detailsByEnvironmentId[environment.id],
            isActive: activeRuntimeEnvironmentId === environment.id,
            remoteUpdate: remoteServerUpdates.get(environment.id),
            remoteServerUpdatesRunning,
            connecting: connectingId === environment.id,
            switching: switchingValue === environment.id,
            disconnecting: disconnectingId === environment.id,
            removing: removingId === environment.id,
            isBusy,
            sshAccessApi: api ?? null,
            sshTargets: targets,
            onConnect,
            onDisconnect,
            onRemove,
            onMakeDefault,
            onMakeLocalDefault,
            onCheckForUpdates,
            onRefreshSshTargets: () => void reload().catch(() => {}),
            onRecheck,
            rechecking
          }
          const row =
            api && getKnotportdSshDeployment(environment) ? (
              <ManagedRuntimeServerRow {...rowProps} api={api} onChanged={onChanged} />
            ) : (
              <RuntimeServerRow {...rowProps} onChanged={onChanged} />
            )
          // Preserve the managed-servers deep link on the first managed row.
          return environment.id === firstManagedId ? (
            <div
              key={environment.id}
              data-settings-section="managed-servers"
              className="scroll-mt-8"
            >
              {row}
            </div>
          ) : (
            <div key={environment.id}>{row}</div>
          )
        })}
        {pending.map((row) => (
          <ServerListRow
            key={row.migrationId}
            layout="inline-status"
            name={targets.find((target) => target.id === row.sshTargetId)?.label ?? row.name}
            meta={<span className="truncate">{migrationPhaseLabel(row.phase, t)}</span>}
            status={{
              label: t('auto.components.settings.serverList.movePaused', 'Move paused'),
              tone: 'muted'
            }}
            primaryAction={
              <Button
                type="button"
                size="xs"
                variant="ghost"
                busy={resumingId === row.migrationId}
                disabled={resumingId !== null}
                onClick={() => void resume(row)}
              >
                {t('auto.components.settings.managedServers.pending.resume', 'Resume')}
              </Button>
            }
          />
        ))}
      </div>
      {/* Only paused moves are listed, so a refused server list has no rows to keep and no toast: it is
          said here, under the moves, with Try again. With servers listed, the toast says it. */}
      <NoticeSlot open={loadFailed && environments.length === 0}>
        <div className="pt-2">
          <EmptyState
            size="row"
            kind="failed"
            animate={false}
            title={t('emptyState.servers.loadFailed', 'Couldn’t load servers')}
            primaryAction={
              onRetryLoad ? { retry: true, busy: loading, onClick: onRetryLoad } : undefined
            }
          />
        </div>
      </NoticeSlot>
    </div>
  )
}
