import { createContext, useContext } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { settingScope } from '../../../../../shared/settings/host-owned-settings'
import { StatusBadge } from '@/components/ui/status-badge'

const PickedSettingsHostContext = createContext<string | null>(null)

/** Names the other host Settings is showing; null while it shows this computer. */
export const PickedSettingsHostProvider = PickedSettingsHostContext.Provider

/** The other host's name from the page, so a pane needs no store subscription of its own to say it. */
export function usePickedSettingsHostName(): string | null {
  return useContext(PickedSettingsHostContext)
}

/** Marks a setting saved on this computer while Settings shows another host. */
export function SettingScopeLabel({
  setting
}: {
  setting: keyof GlobalSettings | undefined
}): React.JSX.Element | null {
  const t = useTranslate()
  const host = useContext(PickedSettingsHostContext)
  if (!setting || host === null || settingScope(setting) !== 'this-computer') {
    return null
  }
  return (
    <StatusBadge variant="tag" data-setting-scope="this-computer">
      {t('components.settings.hostScope.thisComputer', 'This computer')}
    </StatusBadge>
  )
}
