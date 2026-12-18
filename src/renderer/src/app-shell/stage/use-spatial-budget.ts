import { releaseStagePreference, setStagePreference, useStagePreferences } from './stage-preference'
import { useCallback, useLayoutEffect, useMemo, useState } from 'react'
import { useAppStore } from '@/store'
import { SYNC_FIT_PANES_EVENT } from '@/constants/terminal'
import { useWindowWidth } from '@/components/right-sidebar/layout/use-window-width'
import type { AppChromeLayout } from '../chrome/use-app-chrome-layout'
import { hasHorizontalSplit, spatialBudget, type StagePreference } from './spatial-budget'
import type { WindowStage } from './stage-context'
import { onYieldedInspectorRequest } from './inspector-request'

/** Window-local preferences follow the secondary group, never the persisted sidebar preference. */
export function useSpatialBudget(layout: AppChromeLayout): WindowStage {
  const id = useAppStore((s) => (layout.terminalWorkbenchVisible ? s.activeWorktreeId : null))
  const tree = useAppStore((s) => (id ? s.layoutByWorktree[id] : undefined))
  const groupId =
    tree?.type === 'split' && tree.direction === 'horizontal' && tree.second.type === 'leaf'
      ? tree.second.groupId
      : undefined
  const browser = useAppStore((s) => {
    if (!id || !groupId) {
      return false
    }
    const tabId = s.groupsByWorktree[id]?.find((group) => group.id === groupId)?.activeTabId
    return (
      !!tabId &&
      s.unifiedTabsByWorktree[id]?.some(
        (tab) => tab.id === tabId && tab.contentType === 'browser'
      ) === true
    )
  })
  const [externalHost, setExternalHost] = useState<HTMLDivElement | null>(null)
  const focused = useAppStore((s) => !!id && !!groupId && s.activeGroupIdByWorktree[id] === groupId)
  const preference = useStagePreferences((state) => {
    const entry = id ? state.get(id) : undefined
    return entry && entry.groupId === groupId ? entry.preference : undefined
  })
  const prefer = useCallback(
    (next: StagePreference) => {
      if (id) {
        setStagePreference(id, groupId, next)
      }
    },
    [id, groupId]
  )
  const width = useWindowWidth() ?? 0
  const [liveWidth, setLiveWidth] = useState<number | null>(null)
  useLayoutEffect(() => {
    const list = document.querySelector('[data-sidebar-content-shell]')
    if (!list || typeof ResizeObserver === 'undefined') {
      return
    }
    const observer = new ResizeObserver(([entry]) => setLiveWidth(entry.contentRect.width))
    observer.observe(list)
    return () => observer.disconnect()
  }, [layout.showSidebar])
  const listWidth =
    layout.showSidebar && layout.sidebarOpen ? (liveWidth ?? layout.sidebarWidth) : 0
  const available = width - layout.appRailWidth - listWidth - 8
  const [narrowKey, setNarrowKey] = useState<string | null>(null)
  const key = groupId ?? id
  const horizontal = hasHorizontalSplit(tree)
  useLayoutEffect(() => {
    if (!id) {
      return
    }
    if (!horizontal) {
      releaseStagePreference(id)
    }
    // Presentation belongs to the group. Switching tools or adding a page must not change it.
    else if (groupId && !preference) {
      prefer(browser ? 'peek' : 'dock')
    } else if (focused && preference === 'parked') {
      prefer('peek')
    }
  }, [id, horizontal, groupId, browser, preference, prefer, focused])
  const budget = spatialBudget({
    available,
    horizontal,
    browser,
    savedOpen: layout.rightSidebarOpen,
    preference,
    wasNarrow: narrowKey === key
  })
  const { mode, fits, rightSidebarOpen, inspectorLimit } = budget
  useLayoutEffect(() => {
    setNarrowKey(horizontal && !fits ? key : null)
  }, [horizontal, fits, key])
  useLayoutEffect(() => {
    return mode === 'dock' ? onYieldedInspectorRequest(() => prefer('inspector')) : undefined
  }, [mode, prefer])
  useLayoutEffect(() => {
    window.dispatchEvent(new Event(SYNC_FIT_PANES_EVENT))
  }, [mode])
  return useMemo(
    () => ({
      worktreeId: id,
      groupId,
      available,
      mode,
      fits,
      rightSidebarOpen,
      inspectorLimit,
      externalHost,
      setExternalHost,
      prefer
    }),
    [id, groupId, available, mode, fits, rightSidebarOpen, inspectorLimit, prefer, externalHost]
  )
}
