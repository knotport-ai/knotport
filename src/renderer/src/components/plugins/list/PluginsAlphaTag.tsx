import { useTranslate } from '@/i18n/use-translate'
import { StatusBadge } from '@/components/ui/status-badge'

/** Non-interactive Alpha tag on the Plugins overview heading; full notice sits in aria-label and title. */
export function PluginsAlphaTag(): React.JSX.Element {
  const t = useTranslate()
  const notice = t(
    'auto.components.settings.PluginsAlphaNotice.body',
    'The plugin interface may change. Expect nuances.'
  )
  return (
    <StatusBadge
      variant="tag"
      data-plugins-alpha-tag=""
      role="note"
      aria-label={notice}
      title={notice}
    >
      {t('auto.components.settings.PluginsSettingsSection.alpha', 'Alpha')}
    </StatusBadge>
  )
}
