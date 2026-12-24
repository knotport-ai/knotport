import type { UISlice } from '@/store/slices/ui/ui-slice-contract'
import { selectWorkspaceListOpen } from '../../components/app-rail/app-rail-layout'

/** Settings, Activity and Space own the full page, so the workspace list is not beside them. */
export function viewHasSidebar(activeView: UISlice['activeView']): boolean {
  return activeView !== 'settings' && activeView !== 'activity' && activeView !== 'space'
}

/** The status strip belongs to the sidebar: it is on screen exactly while the workspace list is. */
export function selectStatusStripShown(
  state: Pick<UISlice, 'activeView' | 'sidebarOpen'>
): boolean {
  return viewHasSidebar(state.activeView) && selectWorkspaceListOpen(state)
}
