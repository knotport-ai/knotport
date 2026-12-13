import React from 'react'
import { lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'
import type { SidebarAgentsListProps } from '../activity/sidebar/SidebarAgentsList'
import ActivityInbox from '../activity/inbox/ActivityInbox'

// Load the legacy SidebarAgentsList only when the unified inbox is disabled.
const SidebarAgentsList = lazyWithRetry(() => import('../activity/sidebar/SidebarAgentsList'))

/**
 * The floating Activity popover's body: the unified ActivityInbox when enabled, else SidebarAgentsList.
 * Mounted only while active so nothing runs for Activity while the popover is closed (the rail's dot covers unread state).
 */
export function SidebarActivityBody({
  inbox,
  countTarget,
  onNavigate,
  ...props
}: SidebarAgentsListProps & {
  inbox: boolean
  /** The header's slot after its Activity title, for the inbox's row count. */
  countTarget?: HTMLElement | null
  onNavigate?: () => void
}): React.JSX.Element | null {
  if (!inbox) {
    return <SidebarAgentsList {...props} />
  }
  return props.active ? (
    <ActivityInbox
      actionsTarget={props.optionsTarget}
      countTarget={countTarget}
      readFilter={props.readFilter}
      setReadFilter={props.setReadFilter}
      onNavigate={onNavigate}
    />
  ) : null
}
