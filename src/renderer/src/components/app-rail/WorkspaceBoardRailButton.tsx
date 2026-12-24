import React from 'react'
import { Kanban } from '@/components/icons/motion-line-icons'
import { useTranslate } from '@/i18n/use-translate'
import { useWorkspaceBoardOpenState } from '@/components/sidebar/workspace-board/surface/workspace-board-open-state'
import { APP_RAIL_ITEM_ATTRIBUTE, AppRailButton, RailItem } from './AppRailButton'
import { AppRailIcon } from './AppRailIcon'
import { navigateFromRail } from './app-rail-navigation'
import { toggleWorkspaceBoardFromRail } from './toggle-workspace-board'

/** The Workspace board toggle, below the pages. It stays on every page so the buttons under it never move. */
export function WorkspaceBoardRailButton({ tabStop }: { tabStop: boolean }): React.JSX.Element {
  const t = useTranslate()
  const open = useWorkspaceBoardOpenState()
  const buttonRef = React.useRef<HTMLButtonElement | null>(null)
  // Turning the board off in Settings can remove the focused toggle.
  React.useLayoutEffect(() => {
    const button = buttonRef.current
    return () => {
      if (!button || document.activeElement !== button) {
        return
      }
      button
        .closest('[role="toolbar"]')
        ?.querySelector<HTMLElement>(`[${APP_RAIL_ITEM_ATTRIBUTE}="account"]`)
        ?.focus({ preventScroll: true })
    }
  }, [])
  const label = t('auto.components.sidebar.SidebarToolbar.49f62c5665', 'Workspace board')
  return (
    <RailItem
      tooltip={
        open
          ? t('auto.components.sidebar.SidebarToolbar.a30e34eb5c', 'Close workspace board')
          : label
      }
    >
      <AppRailButton
        ref={buttonRef}
        itemId="workspaceBoard"
        icon={<AppRailIcon icon={Kanban} selected={open} />}
        label={label}
        pressed={open}
        tabStop={tabStop}
        onClick={() => navigateFromRail(toggleWorkspaceBoardFromRail)}
      />
    </RailItem>
  )
}
