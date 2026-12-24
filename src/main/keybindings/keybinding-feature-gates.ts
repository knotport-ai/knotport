import type { GlobalSettings } from '../../shared/settings/global-settings-types'
import type { KeybindingActionId } from '../../shared/keybindings/types'

// The Workspace board was removed; a chord saved for it stays stored but falls through.
const DASHBOARD_ON: readonly KeybindingActionId[] = ['workspace.openBoard']
const DASHBOARD_OFF: readonly KeybindingActionId[] = ['dashboard.toggle', 'workspace.openBoard']

/** Actions whose feature is switched off or gone: their saved chords stay stored but must not claim keys. */
export function getUnavailableKeybindingActionIds(
  settings:
    | Pick<GlobalSettings, 'experimentalAgentDashboardPopout' | 'workspaceBoardAvailable'>
    | null
    | undefined
): readonly KeybindingActionId[] {
  return settings?.experimentalAgentDashboardPopout === true ? DASHBOARD_ON : DASHBOARD_OFF
}
