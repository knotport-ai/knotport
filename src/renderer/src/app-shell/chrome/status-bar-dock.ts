import type { UISlice } from '@/store/slices/ui/ui-slice-contract'
import { selectWorkspaceListOpen } from '../../components/app-rail/app-rail-layout'

/** Settings, Activity and Space own the full page, so the workspace list is not beside them. */
export function viewHasSidebar(activeView: UISlice['activeView']): boolean {
  return activeView !== 'settings' && activeView !== 'activity' && activeView !== 'space'
}

/**
 * The status bar sits at the foot of the sidebar while the list is on screen. Everywhere else it is the full-width row
 * under the cards, so its controls stay reachable with the list closed.
 */
export function selectStatusBarDocked(state: Pick<UISlice, 'activeView' | 'sidebarOpen'>): boolean {
  return viewHasSidebar(state.activeView) && selectWorkspaceListOpen(state)
}
