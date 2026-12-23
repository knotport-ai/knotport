import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import type {
  ComputerUsePermissionId,
  ComputerUsePermissionState,
  ComputerUsePermissionStatus
} from '../../../../../shared/computer/computer-use-permissions-types'
import { KNOTPORT_CLOUD_TEAM_POLICY_FLAGS } from '../../../../../shared/knotport-profiles/knotport-cloud-team-policy'
import { useAppStore } from '@/store/index'
import { useKnotportTeamFeatureBlocked } from '@/lib/knotport-team-policy'
import { computerUsePurpose } from '@/lib/computer-use-purpose'
import { Switch } from '../../ui/switch'
import { cn } from '@/lib/class-names'
import { PERMISSIONS } from './computer-use-permissions'
import { ComputerUseSkillSetupPanel } from './ComputerUseSkillSetupPanel'
import { WaylandComputerUseNotice } from './WaylandComputerUseNotice'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { SettingsTextAction } from '../form-controls/SettingsTextAction'
import { SettingsRow } from '../form-controls/SettingsFormControls'
import { COMPUTER_USE_SETTINGS_TARGET_ID } from './computer-use-search'
import { translate } from '@/i18n/i18n'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { StatusBadge, type StatusBadgeTone } from '@/components/ui/status-badge'

function statusLabel(
  status: ComputerUsePermissionStatus | undefined,
  t: Translate = translate
): string {
  switch (status) {
    case 'granted':
      return t('auto.components.settings.ComputerUsePane.statusGranted', 'Granted')
    case 'unsupported':
      return t('auto.components.settings.ComputerUsePane.statusUnsupported', 'macOS only')
    case 'not-granted':
    case undefined:
      return t('auto.components.settings.ComputerUsePane.statusNotEnabled', 'Not enabled')
  }
}

function statusTone(status: ComputerUsePermissionStatus | undefined): StatusBadgeTone {
  return status === 'granted' ? 'success' : 'neutral'
}

export function ComputerUsePane(): React.JSX.Element {
  const t = useTranslate()
  const blocked = useKnotportTeamFeatureBlocked(KNOTPORT_CLOUD_TEAM_POLICY_FLAGS.computerUse)
  const enabled = useAppStore((s) => s.settings?.agentComputerUseEnabled !== false)
  const updateSettings = useAppStore((s) => s.updateSettings)
  if (blocked) {
    return (
      <SettingsGroup id={COMPUTER_USE_SETTINGS_TARGET_ID}>
        <SettingsRow
          label={t('settings.computerUse.teamDisabled', 'Computer Use is turned off by your team.')}
          control={null}
        />
      </SettingsGroup>
    )
  }
  return (
    <div className="space-y-3">
      <SettingsGroup id={COMPUTER_USE_SETTINGS_TARGET_ID}>
        <SettingsRow
          htmlFor="computer-use-enabled"
          label={t('settings.computerUse.enabled', 'Enable Computer Use')}
          description={
            window.api.platform.get().platform === 'darwin' ? computerUsePurpose(t) : undefined
          }
          control={
            <Switch
              id="computer-use-enabled"
              checked={enabled}
              onCheckedChange={(value) => void updateSettings({ agentComputerUseEnabled: value })}
            />
          }
        />
      </SettingsGroup>
      {enabled ? <WaylandComputerUseNotice /> : null}
      {enabled ? <ComputerUseSetup /> : null}
    </div>
  )
}

function ComputerUseSetup(): React.JSX.Element {
  const t = useTranslate()
  const [platform, setPlatform] = useState<NodeJS.Platform | null>(null)
  const [states, setStates] = useState<ComputerUsePermissionState[]>([])
  const [loading, setLoading] = useState(true)
  const [pendingId, setPendingId] = useState<ComputerUsePermissionId | null>(null)
  const [resetting, setResetting] = useState(false)
  // Permission resets invalidate older status probes.
  const resettingRef = useRef(false)
  const permissionOperationSequence = useRef(0)
  const mountedRef = useRef(true)
  const [helperUnavailableReason, setHelperUnavailableReason] = useState<string | null>(null)

  const stateById = useMemo(
    () => new Map(states.map((state) => [state.id, state.status] as const)),
    [states]
  )
  const grantedCount = PERMISSIONS.filter(
    (permission) => stateById.get(permission.id) === 'granted'
  ).length
  const allGranted = grantedCount === PERMISSIONS.length
  const checking = loading && states.length === 0
  const setupUnavailable = helperUnavailableReason !== null
  const resetAccessDisabled =
    resetting || loading || states.length === 0 || pendingId !== null || setupUnavailable
  const summaryTitle = checking
    ? t(
        'auto.components.settings.computerUseSummary.checkingTitle',
        'Checking Computer Use access.'
      )
    : setupUnavailable
      ? t(
          'auto.components.settings.computerUseSummary.unavailableTitle',
          'Computer Use is unavailable.'
        )
      : allGranted
        ? t('auto.components.settings.computerUseSummary.readyTitle', 'Computer Use is ready.')
        : t(
            'auto.components.settings.computerUseSummary.permissionsTitle',
            'Finish setup to use local apps.'
          )
  const missingCount = PERMISSIONS.length - grantedCount
  const summaryDescription = checking
    ? t(
        'auto.components.settings.computerUseSummary.checkingDescription',
        'Knotport is checking macOS privacy permissions for the Computer Use helper.'
      )
    : setupUnavailable
      ? t(
          'auto.components.settings.computerUseSummary.unavailableDescription',
          'Computer Use permissions are unavailable because {{value0}}.',
          { value0: helperUnavailableReason }
        )
      : allGranted
        ? t(
            'auto.components.settings.computerUseSummary.readyDescription',
            'Agents can inspect and operate app windows when you ask.'
          )
        : t(
            'auto.components.settings.computerUseSummary.permissionsRequired',
            '{{value0}} permissions required before agents can operate app windows.',
            {
              value0: missingCount,
              count: missingCount,
              defaultValue_one:
                '{{value0}} permission required before agents can operate app windows.'
            }
          )

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      permissionOperationSequence.current += 1
    }
  }, [])

  const refresh = useCallback(async (): Promise<void> => {
    if (resettingRef.current) {
      return
    }

    const operationId = ++permissionOperationSequence.current
    setLoading(true)
    try {
      const result = await window.api.computerUsePermissions.getStatus()
      if (operationId !== permissionOperationSequence.current) {
        return
      }
      if (!mountedRef.current) {
        return
      }
      setPlatform(result.platform)
      setStates(result.permissions)
      setHelperUnavailableReason(result.helperUnavailableReason)
    } catch (error) {
      if (operationId !== permissionOperationSequence.current || !mountedRef.current) {
        return
      }
      toast.error(
        error instanceof Error
          ? error.message
          : translate(
              'auto.components.settings.ComputerUsePane.2168fa5ab0',
              'Could not load Computer Use permissions'
            )
      )
    } finally {
      if (operationId === permissionOperationSequence.current && mountedRef.current) {
        setLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  // Refresh after returning from System Settings instead of polling an idle pane.
  useEffect(() => {
    const onFocus = (): void => {
      void refresh()
    }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [refresh])

  const openPermission = async (id: ComputerUsePermissionId): Promise<void> => {
    useAppStore.getState().recordFeatureInteraction('computer-use-setup')
    setPendingId(id)
    try {
      const result = await window.api.computerUsePermissions.openSetup({ id })
      if (!mountedRef.current) {
        return
      }
      if (result.launchSuppressed === 'active') {
        toast.message(
          t('settings.computerUse.setupAlreadyOpen', 'Computer Use setup is already open')
        )
      } else if (result.launchSuppressed === 'cooldown') {
        toast.message(
          t(
            'settings.computerUse.setupRecentlyOpened',
            'Wait a few seconds before opening Computer Use setup again'
          )
        )
      } else if (result.launchQueued) {
        toast.message(
          t(
            'auto.components.settings.ComputerUsePane.794807aa21',
            'Queued macOS Privacy & Security; a newer request or a reset may replace it'
          )
        )
      } else if (result.launchedHelper) {
        toast.message(
          result.openedSettings
            ? t(
                'auto.components.settings.ComputerUsePane.697005758f',
                'Opened macOS Privacy & Security'
              )
            : t(
                'auto.components.feature.wall.AgentCapabilitiesSetupAction.e9eb197e12',
                'Opened Computer Use permissions'
              )
        )
      } else {
        toast.message(
          result.platform === 'darwin'
            ? t(
                'auto.components.settings.ComputerUsePane.740766c291',
                'Computer Use setup is already complete'
              )
            : t(
                'auto.components.settings.ComputerUsePane.7801ac08ec',
                'Computer Use permissions are only required on macOS'
              )
        )
      }
    } catch (error) {
      if (mountedRef.current) {
        toast.error(
          error instanceof Error
            ? error.message
            : t(
                'auto.components.settings.ComputerUsePane.5c45349665',
                'Could not open Computer Use permissions'
              )
        )
      }
    } finally {
      if (mountedRef.current) {
        setPendingId(null)
      }
    }
  }

  const resetAccess = async (): Promise<void> => {
    if (resettingRef.current) {
      return
    }

    resettingRef.current = true
    const operationId = ++permissionOperationSequence.current
    setResetting(true)
    try {
      const result = await window.api.computerUsePermissions.reset()
      if (operationId !== permissionOperationSequence.current) {
        return
      }
      if (!mountedRef.current) {
        return
      }
      setPlatform(result.platform)
      setStates(result.permissions)
      setHelperUnavailableReason(result.helperUnavailableReason)
      toast.message(
        t('auto.components.settings.ComputerUsePane.f189f448a3', 'Reset Computer Use access')
      )
    } catch (error) {
      if (operationId !== permissionOperationSequence.current || !mountedRef.current) {
        return
      }
      toast.error(
        error instanceof Error
          ? error.message
          : t(
              'auto.components.settings.ComputerUsePane.3383ea1aab',
              'Could not reset Computer Use permissions'
            )
      )
    } finally {
      if (operationId === permissionOperationSequence.current && mountedRef.current) {
        resettingRef.current = false
        setResetting(false)
        setLoading(false)
      }
    }
  }

  const isMac = platform === null || platform === 'darwin'

  return (
    <div className="space-y-3">
      {isMac ? (
        <SettingsGroup
          title={summaryTitle}
          description={summaryDescription}
          action={
            <SettingsTextAction disabled={resetting} onClick={() => void refresh()}>
              <RefreshCw
                className={cn('size-3.5 text-muted-foreground', loading && 'animate-spin')}
              />
              {t('auto.components.settings.ComputerUsePane.d95d1cfab8', 'Refresh')}
            </SettingsTextAction>
          }
        >
          {PERMISSIONS.map((permission) => {
            const status = stateById.get(permission.id)
            const pending = pendingId === permission.id

            return (
              <div
                key={permission.id}
                data-settings-row=""
                className="flex items-center gap-3 py-3"
              >
                <div className="mt-0.5 self-start text-muted-foreground">{permission.icon}</div>
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="text-sm font-medium">
                      {t(permission.labelKey, permission.labelDefault)}
                    </span>
                    <StatusBadge tone={statusTone(status)}>{statusLabel(status, t)}</StatusBadge>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {t(permission.descriptionKey, permission.descriptionDefault)}
                  </p>
                </div>
                <SettingsTextAction
                  external
                  disabled={
                    resetting ||
                    pending ||
                    status === 'unsupported' ||
                    helperUnavailableReason !== null
                  }
                  onClick={() => void openPermission(permission.id)}
                >
                  {t('auto.components.settings.ComputerUsePane.45f8e22c2e', 'Open')}
                </SettingsTextAction>
              </div>
            )
          })}
          <div data-settings-row="" className="flex justify-end py-3">
            <SettingsTextAction
              className="text-muted-foreground"
              disabled={resetAccessDisabled}
              onClick={() => void resetAccess()}
            >
              {resetting
                ? t('auto.components.settings.ComputerUsePane.506f2acf7a', 'Resetting access...')
                : t('auto.components.settings.ComputerUsePane.6b17602073', 'Reset access')}
            </SettingsTextAction>
          </div>
        </SettingsGroup>
      ) : null}

      <SettingsGroup>
        <div className="py-3">
          <ComputerUseSkillSetupPanel />
        </div>
      </SettingsGroup>
    </div>
  )
}
