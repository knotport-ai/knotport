import type { Translate } from '@/i18n/use-translate'
import type { SettingsStoreModel } from './use-settings-store-model'
import type { SettingsInteractionController } from './use-settings-interaction-controller'
import type { SettingsNavigationModel } from '../navigation/use-settings-navigation-model'
import type { SettingsTerminalModel } from './use-settings-terminal-model'
import type { SettingsNavigationActions, SettingsViewModel } from './settings-view-model'

export type SettingsRenderContext = {
  model: SettingsStoreModel
  interactions: SettingsInteractionController
  navigation: SettingsNavigationModel
  terminal: SettingsTerminalModel
  actions: SettingsNavigationActions
  view: SettingsViewModel
}

/** Name of the remote host Settings is scoped to, or null when scoped to this computer. */
export function getSettingsHostServerName(model: SettingsStoreModel, t: Translate): string | null {
  const { target } = model.settingsHostScope
  return target.kind === 'environment'
    ? (model.runtimeEnvironments.find((entry) => entry.id === target.environmentId)?.name ??
        t('components.settings.notifications.server.fallbackHost', 'this server'))
    : null
}
