import { useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { cleanDesktopRelayOrigin } from '../../../../../shared/remote-runtime/relay/desktop-relay-preference'
import { SettingsSwitchRow } from '../form-controls/SettingsFormControls'

export function MobileRelaySettings(): React.JSX.Element {
  const t = useTranslate()
  const disabled = useAppStore((s) => s.settings?.disableOfficialMobileRelay === true)
  const savedUrl = useAppStore((s) => s.settings?.customMobileRelayUrl ?? '')
  const updateSettings = useAppStore((s) => s.updateSettings)
  return (
    <div className="mt-3 space-y-3">
      <SettingsSwitchRow
        label={t('components.mobile.relay.disableOfficial', 'Disable official relay')}
        description={t(
          'components.mobile.relay.disableOfficialHint',
          'Use LAN, Tailscale, or your own relay to connect.'
        )}
        checked={disabled}
        onChange={() => void updateSettings({ disableOfficialMobileRelay: !disabled })}
      />
      <RelayUrlForm key={savedUrl} savedUrl={savedUrl} />
    </div>
  )
}

function RelayUrlForm({ savedUrl }: { savedUrl: string }): React.JSX.Element {
  const t = useTranslate()
  const id = useId()
  const saveSettings = useAppStore((s) => s.updateSettingsOrThrow)
  const [url, setUrl] = useState(savedUrl)
  const [failed, setFailed] = useState(false)
  const [saving, setSaving] = useState(false)
  const candidate = cleanDesktopRelayOrigin(url)
  const invalid = url.trim().length > 0 && !candidate
  return (
    <form
      className="space-y-1.5"
      onSubmit={(event) => {
        event.preventDefault()
        if (invalid || saving) {
          return
        }
        setFailed(false)
        setSaving(true)
        void saveSettings({ customMobileRelayUrl: candidate })
          .catch(() => setFailed(true))
          .finally(() => setSaving(false))
      }}
    >
      <label htmlFor={id} className="text-sm font-medium">
        {t('components.mobile.relay.customUrl', 'Custom self-hosted relay URL')}
      </label>
      <div className="flex items-center gap-2">
        <Input
          id={id}
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          placeholder="https://relay.example.com"
          aria-invalid={invalid}
          aria-describedby={`${id}-hint`}
          spellCheck={false}
        />
        <Button
          type="submit"
          size="sm"
          disabled={invalid || saving || (candidate ?? '') === savedUrl}
        >
          {t('components.mobile.relay.saveUrl', 'Save')}
        </Button>
      </div>
      <p id={`${id}-hint`} className="text-xs text-muted-foreground">
        {invalid
          ? t(
              'components.mobile.relay.invalidUrl',
              'Enter an HTTPS origin without a path or credentials.'
            )
          : t(
              'components.mobile.relay.customUrlHint',
              'Leave blank to use the official relay when enabled.'
            )}
      </p>
      {failed ? (
        <p role="alert" className="text-xs text-destructive">
          {t('components.mobile.relay.saveFailed', 'Could not save the relay URL.')}
        </p>
      ) : null}
    </form>
  )
}
