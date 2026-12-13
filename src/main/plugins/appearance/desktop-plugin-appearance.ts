import { app, nativeTheme } from 'electron'
import type { Store } from '../../persistence/loading-store/store'
import type { PluginService } from '../plugin-service'
import { syncAppIconWithTheme } from '../../window/desktop-integration/app-icon'
import { resolveNativeThemeSource } from '../../window/presentation/window-material-options'
import { createPluginAppearanceService } from './plugin-appearance-service'

export function createDesktopPluginAppearance(store: Store, plugins: () => PluginService | null) {
  // Why here: desktop settings writes must also retarget Electron's native theme source.
  const appearance = createPluginAppearanceService(
    {
      getSettings: () => store.getSettings(),
      updateSettings: (updates) => {
        const settings = store.updateSettings(updates, { notifyListeners: true })
        nativeTheme.themeSource = resolveNativeThemeSource(settings.theme)
        syncAppIconWithTheme(settings.appIcon)
      }
    },
    app.getPath('userData'),
    plugins
  )
  store.onSettingsChanged((updates) => appearance.settingsChanged(updates))
  return appearance
}
