import { useState } from 'react'
import type {
  BrowserIdentityModeStatus,
  BrowserUserAgentMode
} from '../../../../../shared/browser/identity/browser-user-agent-mode'
import { BROWSER_USER_AGENT_SETTINGS_TARGET_ID } from '@/components/settings/navigation/settings-navigation-types'
import { isLocalDesktopHost } from '@/app-shell/platform/web-client-location'
import { EmptyState } from '@/components/ui/EmptyState'
import { useTranslate } from '@/i18n/use-translate'
import { createAsyncCache, useCachedAsync } from '@/hooks/use-cached-async'
import { describeLoadFailure } from '@/lib/errors/describe-load-failure'
import { useAppStore } from '@/store'
import { FieldHintRow } from '../../ui/field-hint-row'
import { SearchableSetting } from '../section-layout/SearchableSetting'
import { SettingsRow, SettingsSegmentedControl } from '../form-controls/SettingsFormControls'
import { getBrowserUserAgentDescription } from './browser-user-agent-search'

const identityStatus = createAsyncCache<BrowserIdentityModeStatus | null>()

async function readIdentity(): Promise<BrowserIdentityModeStatus | null> {
  try {
    return await window.api.browser.identityGet()
  } catch (error) {
    console.error('[browser-identity] read failed', error)
    throw error
  }
}

export function BrowserUserAgentSetting(): React.JSX.Element {
  const t = useTranslate()
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const title = t('settings.browser.userAgent.title', 'Browser identity')
  // This desktop's identity drives its local, SSH and This device pages whichever host is focused.
  const hostsPages = isLocalDesktopHost()
  const {
    data: status = null,
    error: loadError,
    refreshing,
    refresh,
    update
  } = useCachedAsync(identityStatus, { host: 'local' }, readIdentity, {
    enabled: hostsPages
  })
  const loadFailure =
    loadError === null
      ? null
      : describeLoadFailure(
          loadError,
          t('emptyState.settings.browserIdentityNoun', 'browser identity'),
          t,
          {
            title: t(
              'emptyState.settings.browserIdentityLoadFailed',
              'Couldn’t load browser identity'
            )
          }
        )
  // With nothing read yet the failed state takes the control's place; otherwise the line under the
  // label says what went wrong in the person's words, and the reason goes to the log.
  const error = saveError ?? (status === null ? null : (loadFailure?.title ?? null))
  const hasServers = useAppStore((s) => s.runtimeEnvironments.length > 0)
  const description =
    hostsPages && hasServers
      ? `${getBrowserUserAgentDescription(t)} ${t(
          'settings.browser.userAgent.serverPagesNote',
          "Server (streamed) pages use that server's identity; set it there with knotport browser identity set."
        )}`
      : getBrowserUserAgentDescription(t)

  const changeFailed = (reason: unknown): void => {
    console.error('[browser-identity] change failed', reason)
    setSaveError(
      t(
        'settings.browser.userAgent.changeFailed',
        'Couldn’t change the browser identity. Try again.'
      )
    )
  }

  const setMode = (mode: BrowserUserAgentMode): void => {
    setSaving(true)
    setSaveError(null)
    void window.api.browser
      .identitySet(mode)
      .then((result) => {
        if (!result) {
          setSaveError(
            t('settings.browser.userAgent.unavailable', 'Browser identity is unavailable.')
          )
        } else if (!result.ok) {
          changeFailed(result.error)
        } else {
          update({ identity: result.identity, migrationNotice: null })
        }
      })
      .catch(changeFailed)
      .finally(() => setSaving(false))
  }

  let control: React.JSX.Element
  if (!hostsPages) {
    control = (
      <span className="text-xs text-muted-foreground">
        {t(
          'settings.browser.userAgent.remoteUnsupported',
          'Manage browser identity on the remote host with the Knotport CLI.'
        )}
      </span>
    )
  } else if (status === null && loadFailure) {
    control = (
      <EmptyState
        size="row"
        kind={loadFailure.kind}
        title={loadFailure.title}
        description={loadFailure.description}
        details={loadFailure.details}
        primaryAction={{ retry: true, busy: refreshing, onClick: () => void refresh() }}
      />
    )
  } else if (status?.identity.configuredMode === null) {
    // Name the CLI escape: UI reset could overwrite newer Knotport data, but refusal still needs an actionable recovery route.
    control = (
      <div className="space-y-1 text-right">
        <div className="text-xs text-destructive">
          {t(
            'settings.browser.userAgent.resetRequired',
            'Identity data must be reset explicitly before it can be changed.'
          )}
        </div>
        <div className="text-[11px] text-muted-foreground">
          {t(
            'settings.browser.userAgent.resetRequiredCommand',
            'Reset it from the command line: knotport browser identity set --mode <mode> --reset'
          )}
        </div>
      </div>
    )
  } else {
    control = (
      <div className="flex flex-col items-end gap-1">
        {status || error ? null : (
          <span role="status" className="sr-only">
            {t('settings.browser.userAgent.loading', 'Loading…')}
          </span>
        )}
        <SettingsSegmentedControl<BrowserUserAgentMode>
          size="sm"
          ariaLabel={title}
          value={status?.identity.configuredMode ?? null}
          onChange={setMode}
          options={[
            {
              value: 'clean',
              disabled: saving || !status,
              label: t('settings.browser.userAgent.optionClean', 'Cleaned'),
              tooltip: t(
                'settings.browser.userAgent.optionCleanTooltip',
                'Removes Knotport and Electron tokens to match imported Chrome sessions.'
              )
            },
            {
              value: 'native',
              disabled: saving || !status,
              label: t('settings.browser.userAgent.optionNative', 'Native'),
              tooltip: t(
                'settings.browser.userAgent.optionNativeTooltip',
                "Keeps Electron's built-in identity for sites that reject the cleaned identity."
              )
            }
          ]}
        />
        <FieldHintRow
          description={
            status?.identity.restartRequired
              ? t('settings.browser.userAgent.restartRequired', 'Restart required')
              : undefined
          }
        />
      </div>
    )
  }

  return (
    <SearchableSetting
      id={BROWSER_USER_AGENT_SETTINGS_TARGET_ID}
      title={title}
      description={description}
      keywords={['browser', 'identity', 'user agent', 'native', 'cleaned', 'restart']}
    >
      <SettingsRow
        label={title}
        description={description}
        error={error ?? undefined}
        control={control}
      />
    </SearchableSetting>
  )
}
