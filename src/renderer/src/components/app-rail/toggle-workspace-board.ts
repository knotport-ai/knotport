import { flushSync } from 'react-dom'
import { viewHasSidebar } from '@/app-shell/chrome/status-bar-dock'
import { TOGGLE_WORKSPACE_BOARD_EVENT } from '@/components/sidebar/workspace-board/surface/useWorkspaceBoardPanel'
import { useAppStore } from '@/store/index'
import { activateWorkspacesRailItem, showWorkspaceListThen } from './app-rail-navigation'

/** The rail's board button. The board covers the workspace list's pane, so the list opens first where it is hidden. */
export function toggleWorkspaceBoardFromRail(): void {
  // The sidebar owns the board panel; the same event the app command and shortcut use toggles it.
  const toggle = (): void => {
    window.dispatchEvent(new CustomEvent(TOGGLE_WORKSPACE_BOARD_EVENT))
  }
  if (!viewHasSidebar(useAppStore.getState().activeView)) {
    // Settings and other full pages unmount the sidebar, and the board listens only once it is back.
    flushSync(() => activateWorkspacesRailItem(useAppStore))
    toggle()
    return
  }
  if (!showWorkspaceListThen(useAppStore, toggle)) {
    useAppStore.getState().setSidebarOpen(true)
    toggle()
  }
}
