import { useState } from 'react'
import { Plus } from 'lucide-react'
import type {
  WslHostConnectIntent,
  WslHostPastLiveTerminals
} from '../../../../../../shared/remote-runtime/wsl-hosts/wsl-host-types'
import {
  isWslHostRuntimeEnvironment,
  type PublicKnownRuntimeEnvironment
} from '../../../../../../shared/remote-runtime/host-catalog/runtime-environments'
import { toRuntimeExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import {
  AddRemoteHostDialog,
  type AddRemoteHostMode
} from '../../../sidebar/host-admission/ssh/AddRemoteHostDialog'
import { HostRemoveDialog } from '../../../sidebar/host-lifecycle/HostRemoveDialog'
import { WslHostRestartAsWslHostDialog } from './WslHostRestartAsWslHostDialog'
import {
  useWslHostsAcceptNewWork,
  useWslHostsPaused,
  useWslHostsEnabled,
  useWslHostServerFilesMissing,
  wslHostsAvailable
} from '../../../../runtime/hosts/wsl/use-wsl-hosts-enabled'
import {
  getWslHostServerFilesMissingLabel,
  getWslHostsPausedLabel,
  getWslHostsTurnedOffLabel
} from '../../../sidebar/host-admission/wsl/wsl-host-row-status'
import { Button } from '../../../ui/button'
import { EmptyState } from '@/components/ui/EmptyState'
import { describeLoadFailure } from '@/lib/errors/describe-load-failure'
import { WslMoveUnfinishedNotice } from '../../../wsl-move/WslMoveUnfinishedNotice'
import { readIpcErrorDetail } from '@/runtime/errors/ipc-error'
import { WslHostRow } from './WslHostRow'
import { useWslHostConnectOnLaunch } from './use-wsl-host-connect-on-launch'
import { WslHostsEnabledSetting } from './WslHostsEnabledSetting'

/** Settings → Knotport servers: the WSL hosts switch and the distros added as hosts (Windows). */
export function WslHostsSection({
  onChanged,
  listKnown
}: {
  onChanged: () => void
  /** Whether the server list has answered since the page opened, and not been refused since. */
  listKnown: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  // Read WSL hosts directly because the remote-server catalog excludes them.
  const environments = useAppStore((s) => s.runtimeEnvironments)
  const enabled = useWslHostsEnabled()
  const acceptsNewWork = useWslHostsAcceptNewWork()
  const paused = useWslHostsPaused()
  const serverFilesMissing = useWslHostServerFilesMissing()
  // Share unavailable reasons across every listing of the host.
  const unavailableLabel = serverFilesMissing
    ? getWslHostServerFilesMissingLabel(t)
    : enabled
      ? null
      : getWslHostsTurnedOffLabel(t)
  const statuses = useAppStore((s) => s.wslHostStatuses)
  const [dialogMode, setDialogMode] = useState<AddRemoteHostMode | null>(null)
  const [connectingId, setConnectingId] = useState<string | null>(null)
  const [connectError, setConnectError] = useState<{
    environmentId: string
    distro: string
    error: unknown
  } | null>(null)
  const [removing, setRemoving] = useState<PublicKnownRuntimeEnvironment | null>(null)
  // Forcing past an uncounted census may end terminals the server runs itself, so it asks first.
  const [confirmingForceId, setConfirmingForceId] = useState<string | null>(null)
  const [restarting, setRestarting] = useState<PublicKnownRuntimeEnvironment | null>(null)
  const hosts = environments.filter(isWslHostRuntimeEnvironment)
  const connectOnLaunch = useWslHostConnectOnLaunch(hosts)
  // The switch stays reachable while off; disabled hosts stay listed so projects cannot appear to vanish.
  if (!wslHostsAvailable()) {
    return null
  }

  const connect = async (
    environmentId: string,
    intent?: WslHostConnectIntent,
    pastLiveTerminals?: WslHostPastLiveTerminals
  ): Promise<void> => {
    const api = window.api.runtimeEnvironments?.wslHosts
    if (!api || connectingId) {
      return
    }
    setConnectingId(environmentId)
    setConnectError(null)
    try {
      // Update retries a deferred or skipped update behind the terminal check; Force passes it.
      await api.connect({
        environmentId,
        ...(intent ? { intent } : {}),
        ...(pastLiveTerminals ? { pastLiveTerminals } : {})
      })
      onChanged()
    } catch (error) {
      const targetHost = hosts.find((entry) => entry.id === environmentId)
      const distro = targetHost?.knotportdDeployment.distro ?? targetHost?.name ?? environmentId
      setConnectError({
        environmentId,
        distro,
        error: readIpcErrorDetail(error) ?? error
      })
    } finally {
      setConnectingId(null)
    }
  }

  return (
    <div className="scroll-mt-8 space-y-2" data-settings-section="wsl-hosts">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0 space-y-0.5">
          <div className="text-sm font-medium">
            {t('auto.components.settings.wslHosts.title', 'WSL hosts')}
          </div>
          <p className="text-xs text-muted-foreground">
            {unavailableLabel ??
              (paused
                ? getWslHostsPausedLabel(t)
                : t(
                    'auto.components.settings.wslHosts.description',
                    'Knotport runs a server inside each distro. To start a stopped distro, click Start, open a terminal, or connect it here.'
                  ))}
          </p>
        </div>
        {acceptsNewWork ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={serverFilesMissing}
            onClick={() => setDialogMode('wsl')}
          >
            <Plus />
            {t('auto.components.settings.wslHosts.add', 'Add WSL distro')}
          </Button>
        ) : null}
      </div>
      <WslHostsEnabledSetting />
      {connectError
        ? (() => {
            const failure = describeLoadFailure(connectError.error, connectError.distro, t, {
              title: t('emptyState.settings.cantReachDistro', 'Couldn’t reach {{distro}}', {
                distro: connectError.distro
              }),
              preserveTitle: true
            })
            return (
              <EmptyState
                size="row"
                kind={failure.kind}
                title={failure.title}
                description={failure.description}
                details={failure.details}
                primaryAction={{
                  retry: true,
                  busy: connectingId === connectError.environmentId,
                  onClick: () => void connect(connectError.environmentId)
                }}
              />
            )
          })()
        : null}
      {hosts.length > 0 ? (
        <div className="divide-y divide-settings-divider overflow-hidden rounded-settings-group border border-border bg-settings-surface">
          {hosts.map((environment) => {
            // A distro list: WSL registers a handful at most, so no bounded host picker.
            return (
              <WslHostRow
                key={environment.id}
                environment={environment}
                status={statuses[environment.id]}
                unavailableLabel={unavailableLabel}
                acceptsNewWork={acceptsNewWork}
                connectingId={connectingId}
                confirmingForceId={confirmingForceId}
                setConfirmingForceId={setConfirmingForceId}
                connect={connect}
                onRestart={setRestarting}
                onRemove={setRemoving}
                connectOnLaunch={connectOnLaunch.isOn(environment.id)}
                onConnectOnLaunchChange={
                  connectOnLaunch.set
                    ? (enabled) => connectOnLaunch.set?.(environment.id, enabled)
                    : null
                }
              />
            )
          })}
        </div>
      ) : (
        // Until the server list answers, or after it is refused, none listed is not none added: the line
        // keeps its place unseen and unsaid, and is said once a read shows it true.
        <div
          aria-hidden={!listKnown || undefined}
          inert={!listKnown || undefined}
          className={listKnown ? undefined : 'invisible'}
        >
          <EmptyState
            key={listKnown ? 'said' : 'held'}
            size="row"
            kind="first-use"
            announce={listKnown}
            title={t('emptyState.settings.noWslHosts', 'No WSL hosts yet')}
          />
        </div>
      )}
      {enabled && !serverFilesMissing ? <WslMoveUnfinishedNotice /> : null}
      <WslHostRestartAsWslHostDialog
        hostName={restarting?.name ?? null}
        onOpenChange={(open) => {
          if (!open) {
            setRestarting(null)
          }
        }}
        onConfirm={() => {
          const environmentId = restarting?.id
          setRestarting(null)
          if (environmentId) {
            void connect(environmentId, 'restart-as-wsl-host')
          }
        }}
      />
      {removing ? (
        <HostRemoveDialog
          open
          onOpenChange={(open) => {
            if (!open) {
              setRemoving(null)
              onChanged()
            }
          }}
          hostId={toRuntimeExecutionHostId(removing.id)}
          label={removing.name}
          target={{ kind: 'wsl', environmentId: removing.id }}
        />
      ) : null}
      <AddRemoteHostDialog
        mode={dialogMode}
        onOpenChange={(mode) => {
          setDialogMode(mode)
          if (mode === null) {
            onChanged()
          }
        }}
      />
    </div>
  )
}
