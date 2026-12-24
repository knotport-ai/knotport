import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { getExplorerTreeView } from '@/store/slices/right-sidebar/right-sidebar-route'
import { useShallow } from 'zustand/react/shallow'
import { SYNC_FIT_PANES_EVENT } from '@/constants/terminal'
import { canShowRightSidebarForView } from '@/components/right-sidebar/visibility/right-sidebar-visibility'
import { resolveLeftSidebarStyleVariables } from '@/app-shell/appearance/left-sidebar-appearance'
import { resolveLeftTitlebarChromeLayout } from '@/app-shell/chrome/titlebar-left-chrome'
import { selectWorktreeCreationSurfaceShown } from '@/lib/workspace/creation/worktree-creation-surface'
import { useAppStore } from '../../store/index'
import { conversationOriginKey } from '@/store/slices/ui/conversation-associated-tabs'
import { associatedTabUsesWorkbench } from '@/components/conversations/ConversationAssociatedTabPane'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../shared/workspace/identity/floating-workspace-id'
import { hasCustomTitleBar } from './app-window-chrome'
import { viewHasSidebar } from './status-strip-shown'
import { selectActiveTerminalChromeState } from './active-terminal-chrome-selector'
import {
  APP_RAIL_WIDTH,
  selectRailPageHidesWorkspaceList
} from '../../components/app-rail/app-rail-layout'
import {
  hasRequestedBackgroundTerminalWorktreeMount,
  subscribeBackgroundTerminalWorktreeMountRequests
} from '../../components/terminal/workspace-mounting/background-terminal-worktree-mount'

export type AppChromeLayout = ReturnType<typeof useAppChromeLayout>

/** Derive titlebar, tab-strip ownership and surface mount decisions from store state. */
export function useAppChromeLayout() {
  const activeView = useAppStore((s) => s.activeView)
  const savedSidebarOpen = useAppStore((s) => s.sidebarOpen)
  const sidebarWidth = useAppStore((s) => s.sidebarWidth)
  // With the rail on, a rail page fills the width: the list collapses for layout only and the saved state is kept.
  const listHiddenByRailPage = useAppStore(selectRailPageHidesWorkspaceList)
  const sidebarOpen = savedSidebarOpen && !listHiddenByRailPage
  const rightSidebarOpen = useAppStore((s) => s.rightSidebarOpen)
  const rightSidebarTab = useAppStore((s) => s.rightSidebarTab)
  const rightSidebarExplorerView = useAppStore(getExplorerTreeView)
  const isFullScreen = useAppStore((s) => s.isFullScreen)
  const settings = useAppStore((s) => s.settings)
  const appRailWidth = APP_RAIL_WIDTH
  const activePendingCreationId = useAppStore((s) => s.activePendingCreationId)
  // Booleans only: App owns this hook, and raw active ids would re-render the whole app on every workspace switch.
  const { hasActiveWorktree, hasTabBar, activeTabCanExpand, effectiveActiveTabExpanded } =
    useAppStore(
      useShallow((s) => {
        const chrome = selectActiveTerminalChromeState(s)
        return {
          hasActiveWorktree: chrome.activeWorktreeId !== null,
          hasTabBar: chrome.tabCount >= 2,
          activeTabCanExpand: chrome.activeTabCanExpand,
          effectiveActiveTabExpanded: chrome.effectiveActiveTabExpanded
        }
      })
    )
  const backgroundTerminalMountRequested = useSyncExternalStore(
    subscribeBackgroundTerminalWorktreeMountRequests,
    hasRequestedBackgroundTerminalWorktreeMount,
    hasRequestedBackgroundTerminalWorktreeMount
  )

  const leftSidebarStyle = useMemo(() => resolveLeftSidebarStyleVariables(settings), [settings])

  // Floating tabs need workbench unsaved-close/quit protection even without an active workspace.
  const floatingWorkspaceHasTabs = useAppStore(
    (s) => (s.unifiedTabsByWorktree[FLOATING_TERMINAL_WORKTREE_ID]?.length ?? 0) > 0
  )
  const conversationWorkbenchTabActive = useAppStore((s) => {
    const originKey =
      s.activeView === 'contact-chat' && s.activeContactChat
        ? conversationOriginKey({
            kind: 'people',
            accountId: s.activeContactChat.accountId,
            originId: s.activeContactChat.personId
          })
        : s.activeView === 'group-chat' && s.activeGroupChat
          ? conversationOriginKey({
              kind: 'group',
              accountId: s.activeGroupChat.accountId,
              originId: s.activeGroupChat.conversationId
            })
          : null
    if (!originKey) {
      return false
    }
    const activeAssocId = s.activeAssociatedTabByConversation[originKey]
    if (!activeAssocId) {
      return false
    }
    const tab = (s.conversationAssociatedTabsByKey[originKey] ?? []).find(
      (entry) => entry.id === activeAssocId
    )
    return tab ? associatedTabUsesWorkbench(tab) : false
  })
  const canMountTerminalWorkbenchNow =
    hasActiveWorktree ||
    backgroundTerminalMountRequested ||
    floatingWorkspaceHasTabs ||
    conversationWorkbenchTabActive
  // Use state so discarded renders cannot leak the mount latch; the OR below covers this render.
  const [hasMountedTerminalWorkbench, setHasMountedTerminalWorkbench] = useState(false)
  if (canMountTerminalWorkbenchNow && !hasMountedTerminalWorkbench) {
    setHasMountedTerminalWorkbench(true)
  }
  // Lazy-mount for tabs, then retain hidden panes through temporary null selection during sleep/shutdown.
  const shouldMountTerminalWorkbench = canMountTerminalWorkbenchNow || hasMountedTerminalWorkbench
  // Creation owns faux chrome throughout; retain the previous workspace without its real chrome.
  const creationLayoutActive = useAppStore(selectWorktreeCreationSurfaceShown)
  const workspaceChromeActive =
    activeView === 'terminal' && hasActiveWorktree && !creationLayoutActive
  // Activity/Space own full pages and hide the workspace sidebar.
  const showSidebar = viewHasSidebar(activeView)
  // Folded or not, these keep the same shell, so folding the list moves only the page's left edge.
  const stackedLayoutActive =
    !workspaceChromeActive && !creationLayoutActive && showSidebar && !listHiddenByRailPage
  // Creation retains sidebar chrome; workspaceChromeActive gates the workspace tabs.
  const leftTitlebarChromeLayout = resolveLeftTitlebarChromeLayout({
    workspaceChromeActive,
    stackedLayoutActive,
    creationLayoutActive,
    sidebarOpen
  })

  // Fit terminals before paint in the width-change frame to avoid transient wrong sizes.
  useLayoutEffect(() => {
    window.dispatchEvent(new CustomEvent(SYNC_FIT_PANES_EVENT))
  }, [sidebarOpen, rightSidebarOpen, appRailWidth])

  const titlebarLeftControlsRef = useRef<HTMLDivElement | null>(null)
  const [collapsedSidebarHeaderWidth, setCollapsedSidebarHeaderWidth] = useState(0)
  useLayoutEffect(() => {
    const controls = titlebarLeftControlsRef.current
    // Only a floating header overlaps the strip, and only where the cards start at the window's top edge. The row itself is as wide as the folding list, so measuring it would
    // re-render the app at every intermediate width; its groups keep their size.
    if (!hasCustomTitleBar || !controls || sidebarOpen) {
      return
    }

    const updateWidth = (): void => {
      let width = 0
      for (const group of controls.children) {
        width +=
          group.getBoundingClientRect().width +
          (Number.parseFloat(getComputedStyle(group).marginRight) || 0)
      }
      setCollapsedSidebarHeaderWidth(width)
    }

    updateWidth()
    const observer = new ResizeObserver(() => {
      updateWidth()
    })
    for (const group of controls.children) {
      observer.observe(group)
    }
    return () => observer.disconnect()
  }, [
    isFullScreen,
    settings?.showTitlebarAppName,
    showSidebar,
    leftTitlebarChromeLayout.isFloating,
    sidebarOpen
  ])

  return {
    activeView,
    activePendingCreationId,
    activeTabCanExpand,
    appRailWidth,
    // Tab strips start right of the rail, so they only reserve the header's overhang past it.
    collapsedSidebarHeaderWidth: Math.max(0, collapsedSidebarHeaderWidth - appRailWidth),
    creationLayoutActive,
    hasActiveWorktree,
    isFullScreen,
    leftSidebarStyle,
    leftTitlebarChromeLayout,
    rightSidebarExplorerView,
    rightSidebarOpen,
    rightSidebarTab,
    shouldMountTerminalWorkbench,
    showSidebar,
    // Keep the pending composer in the same viewport as the workspace it hands off to.
    showRightSidebarControls: canShowRightSidebarForView(activeView),
    showTitlebarAppName: settings?.showTitlebarAppName !== false,
    showTitlebarExpandButton: workspaceChromeActive && !hasTabBar && effectiveActiveTabExpanded,
    // Whether the list shows (the saved state, except collapsed on a rail page).
    sidebarOpen,
    // The user's saved choice and width; rail pages size the titlebar's left segment from them.
    savedSidebarOpen,
    sidebarWidth,
    listHiddenByRailPage,
    stackedLayoutActive,
    // Retained workbench panes need a separate visibility condition.
    terminalWorkbenchVisible: workspaceChromeActive || conversationWorkbenchTabActive,
    titlebarLeftControlsRef,
    workspaceChromeActive
  }
}
