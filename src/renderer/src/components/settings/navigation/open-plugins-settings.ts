import { useAppStore } from '@/store/index'

export function openShortcutsSettingsFromPlugins(fromRailPage: boolean): void {
  const state = useAppStore.getState()
  state.openSettingsTarget({ pane: 'shortcuts', repoId: null })
  if (fromRailPage) {
    state.openSettingsPage()
  }
}
