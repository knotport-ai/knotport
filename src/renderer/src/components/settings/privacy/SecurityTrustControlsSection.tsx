import React, { useCallback, useEffect, useState } from 'react'
import { Globe, KeyRound, Lock } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { SettingsSwitchRow } from '../form-controls/SettingsFormControls'
import {
  LOCAL_SETTINGS_HOST_SCOPE,
  type SettingsHostScope
} from '../host-scope/settings-host-scope'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { StatusBadge } from '@/components/ui/status-badge'

const SIGNED_OWNER_RUNS_STORAGE_KEY = 'knotport.security.requireSignedOwnerRuns'

export type SecurityTrustControlsSectionProps = {
  hostScope?: SettingsHostScope
  requireSignedOwnerRuns?: boolean
  onToggleRequireSignedOwnerRuns?: (enabled: boolean) => void
}

function readStoredBoolean(key: string, fallback: boolean): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return fallback
    }
    const raw = window.localStorage.getItem(key)
    if (raw === 'true') {
      return true
    }
    if (raw === 'false') {
      return false
    }
  } catch {
    // Storage may be unavailable in restricted contexts.
  }
  return fallback
}

function writeStoredBoolean(key: string, value: boolean): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(key, value ? 'true' : 'false')
    }
  } catch {
    // Best-effort local preference persistence.
  }
}

export function SecurityTrustControlsSection({
  hostScope = LOCAL_SETTINGS_HOST_SCOPE,
  requireSignedOwnerRuns: controlledRequireSigned,
  onToggleRequireSignedOwnerRuns
}: SecurityTrustControlsSectionProps): React.JSX.Element {
  const t = useTranslate()
  const [localRequireSigned, setLocalRequireSigned] = useState<boolean>(() =>
    readStoredBoolean(SIGNED_OWNER_RUNS_STORAGE_KEY, false)
  )
  const [pinnedDeviceCount, setPinnedDeviceCount] = useState<number>(0)

  useEffect(() => {
    if (!hostScope.available) {
      return
    }
    let canceled = false
    void callRuntimeRpc<{
      activePinnedKeys?: Readonly<Record<string, string>>
      pinnedDevices?: readonly { revokedAt?: string | null }[]
    }>(hostScope.target, 'security.deviceAuthority.list', {})
      .then((result) => {
        if (canceled) {
          return
        }
        const activeCount = result?.activePinnedKeys
          ? Object.keys(result.activePinnedKeys).length
          : Array.isArray(result?.pinnedDevices)
            ? result.pinnedDevices.filter((device) => !device.revokedAt).length
            : 0
        setPinnedDeviceCount(activeCount)
      })
      .catch(() => {
        // Keep count at 0 when the host runtime does not expose device authority.
      })
    return () => {
      canceled = true
    }
  }, [hostScope.available, hostScope.target])

  const requireSignedOwnerRuns = controlledRequireSigned ?? localRequireSigned

  const handleToggleRequireSigned = useCallback((): void => {
    const next = !requireSignedOwnerRuns
    if (controlledRequireSigned === undefined) {
      setLocalRequireSigned(next)
      writeStoredBoolean(SIGNED_OWNER_RUNS_STORAGE_KEY, next)
    }
    onToggleRequireSignedOwnerRuns?.(next)
  }, [controlledRequireSigned, onToggleRequireSignedOwnerRuns, requireSignedOwnerRuns])

  const pinnedDeviceLabel =
    pinnedDeviceCount === 1
      ? t('settings.privacy.trustControls.pinnedDeviceSingular', '1 pinned device')
      : t('settings.privacy.trustControls.pinnedDevicePlural', '{{count}} pinned devices', {
          count: pinnedDeviceCount
        })

  return (
    <div className="flex flex-col gap-3">
      <SettingsGroup
        id="privacy-trust-controls"
        title={
          <span className="text-sm font-semibold">
            {t('settings.privacy.trustControls.title', 'Trust and isolation controls')}
          </span>
        }
        description={t(
          'settings.privacy.trustControls.description',
          'Kernel-enforced sandboxing, local signature verification, and tool schema integrity.'
        )}
      >
        <SettingsSwitchRow
          setting="requireSignedOwnerRuns"
          label={
            <span className="inline-flex flex-wrap items-center gap-2 text-[13px] font-medium">
              <KeyRound className="size-3.5 text-muted-foreground" aria-hidden="true" />
              {t(
                'settings.privacy.trustControls.tailnetLockTitle',
                'Device-signed remote commands (Tailnet-Lock)'
              )}
              {pinnedDeviceCount > 0 ? (
                <StatusBadge variant="tag">{pinnedDeviceLabel}</StatusBadge>
              ) : null}
            </span>
          }
          description={t(
            'settings.privacy.trustControls.tailnetLockDescription',
            'Desktop independently verifies Ed25519 owner device signatures before executing remote owner commands.'
          )}
          ariaLabel={t(
            'settings.privacy.trustControls.tailnetLockTitle',
            'Device-signed remote commands (Tailnet-Lock)'
          )}
          checked={requireSignedOwnerRuns}
          onChange={handleToggleRequireSigned}
        />
      </SettingsGroup>

      <SettingsGroup
        id="privacy-encryption-boundary"
        title={
          <span className="text-sm font-semibold">
            {t('settings.privacy.encryptionBoundary.title', 'Encryption boundary summary')}
          </span>
        }
        description={t(
          'settings.privacy.encryptionBoundary.description',
          'Exact transport and end-to-end encryption scope for each messaging channel.'
        )}
      >
        <div
          className="py-2"
          role="table"
          aria-label={t(
            'settings.privacy.encryptionBoundary.tableLabel',
            'Encryption boundary summary'
          )}
        >
          <div
            role="row"
            className="grid grid-cols-1 gap-1 border-b border-settings-divider pb-2 text-xs font-medium text-muted-foreground sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] sm:gap-4"
          >
            <span role="columnheader">
              {t('settings.privacy.encryptionBoundary.channelHeader', 'Channel')}
            </span>
            <span role="columnheader" className="sm:text-right">
              {t('settings.privacy.encryptionBoundary.protectionHeader', 'Protection')}
            </span>
          </div>

          <div
            role="row"
            data-settings-row=""
            className="grid grid-cols-1 items-center gap-1.5 py-2.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] sm:gap-4"
          >
            <div
              role="cell"
              className="flex items-center gap-2 text-[13px] font-medium text-foreground"
            >
              <Lock className="size-3.5 shrink-0 text-emerald-500" aria-hidden="true" />
              <span>
                {t(
                  'settings.privacy.encryptionBoundary.privateModeLabel',
                  '1:1 Private Mode & Paired Device Relay'
                )}
              </span>
            </div>
            <div role="cell" className="flex sm:justify-end">
              <StatusBadge tone="success">
                {t('settings.privacy.encryptionBoundary.privateModeValue', 'End-to-End Encrypted')}
              </StatusBadge>
            </div>
          </div>

          <div
            role="row"
            data-settings-row=""
            className="grid grid-cols-1 items-center gap-1.5 border-t border-settings-divider py-2.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] sm:gap-4"
          >
            <div
              role="cell"
              className="flex items-center gap-2 text-[13px] font-medium text-foreground"
            >
              <Globe className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span>
                {t(
                  'settings.privacy.encryptionBoundary.standardChannelsLabel',
                  'Standard DMs & Groups'
                )}
              </span>
            </div>
            <div role="cell" className="text-xs text-muted-foreground sm:text-right">
              {t(
                'settings.privacy.encryptionBoundary.standardChannelsValue',
                'TLS in transit · Synced on server (MLS e2e-v1 ready)'
              )}
            </div>
          </div>
        </div>
      </SettingsGroup>
    </div>
  )
}
