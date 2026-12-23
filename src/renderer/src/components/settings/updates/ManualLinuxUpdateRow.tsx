import type React from 'react'
import { ExternalLink } from 'lucide-react'
import { Button } from '../../ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { KNOTPORT_DOWNLOADS_URL } from '../../../../../shared/updater/manual-linux-updates'
import { SettingsRow } from '../form-controls/SettingsFormControls'

/** Replaces the update status on Linux, where the packages have no in-app updater to drive it. */
export function ManualLinuxUpdateRow({
  appVersion
}: {
  appVersion: string | null
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <SettingsRow
      label={
        appVersion
          ? t('settings.general.about.version', 'Knotport {{version}}', { version: appVersion })
          : t('settings.general.about.title', 'Knotport Updates')
      }
      description={t(
        'settings.about.linux.description',
        'Knotport does not update itself on Linux. Download the new version and install it over this one. Your data stays in place.'
      )}
      control={
        <Button
          variant="outline"
          size="sm"
          className="gap-1.5"
          onClick={() => void window.api.shell.openUrl(KNOTPORT_DOWNLOADS_URL)}
        >
          <ExternalLink className="size-3.5" />
          {t('settings.about.linux.download', 'Open downloads')}
        </Button>
      }
    />
  )
}
