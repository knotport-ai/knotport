import { useTranslate } from '@/i18n/use-translate'
import { SettingsRow } from '../form-controls/SettingsFormControls'
import { SettingsGroup } from '../section-layout/SettingsGroup'

/** The Linux provider refuses keyboard and pointer input on Wayland; say so before an agent hits it. */
export function WaylandComputerUseNotice(): React.JSX.Element | null {
  const t = useTranslate()
  if (window.api.platform.get().displayServer !== 'wayland') {
    return null
  }
  return (
    <SettingsGroup>
      <SettingsRow
        label={t('settings.computerUse.waylandTitle', 'Limited on Wayland')}
        description={t(
          'settings.computerUse.waylandNotice',
          'Agents can read app windows and use their labeled controls. Wayland blocks simulated typing and pointer input in other apps. Sign in with an X11 session for full control.'
        )}
        control={null}
      />
    </SettingsGroup>
  )
}
