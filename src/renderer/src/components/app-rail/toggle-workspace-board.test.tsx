// @vitest-environment happy-dom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { viewHasSidebar } from '@/app-shell/chrome/status-bar-dock'
import { useWorkspaceBoardPanel } from '@/components/sidebar/workspace-board/surface/useWorkspaceBoardPanel'
import { useAppStore } from '@/store'
import { toggleWorkspaceBoardFromRail } from './toggle-workspace-board'

function BoardOwner(): React.JSX.Element {
  return <p>{useWorkspaceBoardPanel().workspaceBoardOpen ? 'open' : 'closed'}</p>
}

/** Mounts the board's owner the way the shell does: only on views that have the sidebar. */
function Shell(): React.JSX.Element | null {
  return useAppStore((s) => viewHasSidebar(s.activeView)) ? <BoardOwner /> : null
}

beforeEach(() => useAppStore.setState({ activeView: 'terminal', sidebarOpen: true }))

afterEach(() => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

it.each(['terminal', 'group-chat', 'tasks', 'automations', 'settings'] as const)(
  'opens the board beside the list from %s',
  (activeView) => {
    useAppStore.setState({ activeView, sidebarOpen: false })
    render(<Shell />)
    act(toggleWorkspaceBoardFromRail)
    expect(screen.getByText('open')).not.toBeNull()
    expect(useAppStore.getState().sidebarOpen).toBe(true)

    act(toggleWorkspaceBoardFromRail)
    expect(screen.getByText('closed')).not.toBeNull()
  }
)
