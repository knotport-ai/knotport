import type { Tab } from '../../../../../../shared/workspace-layout/tab-groups/tab-types'
import { ownWorkspaceValues } from '@/lib/workspace/ownership/own-workspace-entries'

/** Presentation actions use terminal entityId for backed tabs, unified ID for rowless structured chats. */
export function findRenamableUnifiedTab(
  unifiedTabsByWorktree: Record<string, Tab[]>,
  tabId: string
): Tab | undefined {
  let agentSession: Tab | undefined
  for (const tabs of ownWorkspaceValues(unifiedTabsByWorktree)) {
    for (const entry of tabs) {
      if (entry.contentType === 'terminal' && entry.entityId === tabId) {
        return entry
      }
      if (!agentSession && entry.contentType === 'agent-session' && entry.id === tabId) {
        agentSession = entry
      }
    }
  }
  return agentSession
}

/** Color actions accept a terminal entityId or any unified tab ID (chat, room, browser, editor, simulator). */
export function findColorableUnifiedTab(
  unifiedTabsByWorktree: Record<string, Tab[]>,
  tabId: string
): Tab | undefined {
  let byId: Tab | undefined
  for (const tabs of ownWorkspaceValues(unifiedTabsByWorktree)) {
    for (const entry of tabs) {
      if (entry.contentType === 'terminal' && entry.entityId === tabId) {
        return entry
      }
      if (!byId && entry.id === tabId) {
        byId = entry
      }
    }
  }
  return byId
}
