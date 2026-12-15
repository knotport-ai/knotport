import type { AgentJournalMessageItem } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import type { AgentChatPermissionChoice } from '../../../../shared/agent-launch/permissions/agent-chat-permission-mode'
import { agentChatPermissionModes } from '../../../../shared/agent-launch/permissions/agent-chat-permission-support'

type Ceiling = NonNullable<AgentJournalMessageItem['queuedPermissionCeiling']>

function limited(mode: string | null | undefined): Ceiling | undefined {
  return mode === 'ask' || mode === 'accept-edits' || mode === 'auto' ? mode : undefined
}

/** Merge independent limits. Approving edits and delegating approvals to Auto are distinct. */
export function queuedPermissionCeiling(
  first: string | null | undefined,
  second: string | null | undefined
): Ceiling | undefined {
  const a = limited(first)
  const b = limited(second)
  return a && b && a !== b ? 'ask' : (a ?? b)
}

export function permissionWithinQueuedCeiling(
  provider: string,
  current: AgentChatPermissionChoice | null | undefined,
  ceiling: Ceiling
): AgentChatPermissionChoice | null {
  const support = agentChatPermissionModes(provider)
  if (!support || current == null) {
    return null
  }
  const limit = queuedPermissionCeiling(current, ceiling) ?? ceiling
  return support.modes.some((option) => option === limit) ? limit : 'ask'
}
