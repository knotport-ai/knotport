import type { UISlice } from '@/store/slices/ui/ui-slice-contract'
import type { AppState } from '@/store/types'
import { selectActivityInboxEnabled } from '@/lib/activity-center-enabled'
import { isWorkspaceBoardAvailable } from '../../../../shared/settings/workspace-board-availability'
import { selectWorkspaceListOpen } from './app-rail-layout'

// Why one numeric selector: the rail re-reads it on every store write, and a primitive bit set replaces the separate
// Workspaces-active and list-body selectors without allocating, so Activity adds no selector to the rail.
const WORKSPACES_ACTIVE = 1
const ACTIVITY_ACTIVE = 2
const LIST_SHOWS_ACTIVITY = 4
const ACTIVITY_INBOX = 8

export function selectRailListState(
  state: Pick<UISlice, 'activeView' | 'sidebarBody'> & Pick<AppState, 'settings'>
): number {
  const inbox = selectActivityInboxEnabled(state)
  let bits = inbox ? ACTIVITY_INBOX : 0
  if (state.activeView === 'terminal') {
    bits |= WORKSPACES_ACTIVE
  }
  return bits
}

export type RailListState = {
  workspacesActive: boolean
  activityActive: boolean
  listShowsWorkspaces: boolean
  /** The rail shows Activity (app rail and Activity Center on). */
  activityInbox: boolean
}

export function decodeRailListState(bits: number): RailListState {
  return {
    workspacesActive: (bits & WORKSPACES_ACTIVE) !== 0,
    activityActive: (bits & ACTIVITY_ACTIVE) !== 0,
    listShowsWorkspaces: (bits & LIST_SHOWS_ACTIVITY) === 0,
    activityInbox: (bits & ACTIVITY_INBOX) !== 0
  }
}

/** Mirrors the board's rail slot for focus recovery before the layout commits. */
export function selectWorkspaceBoardShown(
  state: Parameters<typeof selectRailListState>[0] & Parameters<typeof selectWorkspaceListOpen>[0]
): boolean {
  return (
    (selectRailListState(state) & WORKSPACES_ACTIVE) !== 0 &&
    selectWorkspaceListOpen(state) &&
    isWorkspaceBoardAvailable(state.settings)
  )
}
