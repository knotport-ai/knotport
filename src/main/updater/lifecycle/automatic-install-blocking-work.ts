import { isAgentStatusFresh } from '../../../shared/agent-status/contracts/agent-status-freshness'
import type { AgentStatusIpcPayload } from '../../../shared/agent-status/contracts/agent-status-ipc-payload'
import { structuredAgentSessionIdFromTabId } from '../../../shared/agent-session/view/structured-agent-session-tab-id'
import {
  hasInProcessTerminalSessions,
  inProcessTerminalPtyIds
} from '../../ipc/pty/provider/kill-all'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import {
  hasPlainSshTerminalSessions,
  plainSshTerminalTargetIds
} from '../../ssh/plain-ssh-terminal/plain-ssh-terminal-sessions'

/** Whether restarting for an automatic update would terminate live in-process terminals or native chats. */
export function hasAutomaticInstallBlockingWork(): boolean {
  return (
    hasInProcessTerminalSessions() ||
    hasPlainSshTerminalSessions() ||
    (getStructuredAgentSessionHost()?.reads.agentsStoppedByQuit().length ?? 0) > 0
  )
}

/** Counts only: these are logged, so they never name a chat or a host. */
export type PublicRestartBlockers = {
  inProcessTerminals: number
  sshTerminals: number
  workingChats: number
}

/** Work a public update restart would cut off. Agents the terminal daemon keeps are not listed. */
export function readPublicRestartBlockers(
  agentStatuses: readonly AgentStatusIpcPayload[],
  now = Date.now()
): PublicRestartBlockers {
  const reads = getStructuredAgentSessionHost()?.reads
  const stoppedChats = reads?.agentsStoppedByQuit() ?? []
  const statusByChat = new Map<string, AgentStatusIpcPayload>()
  if (stoppedChats.length > 0) {
    for (const row of agentStatuses) {
      const sessionId =
        row.structuredHost && row.tabId && structuredAgentSessionIdFromTabId(row.tabId)
      if (sessionId) {
        statusByChat.set(sessionId, row)
      }
    }
  }
  return {
    inProcessTerminals: inProcessTerminalPtyIds().length,
    // A closing terminal has left the target list but still ends with this process.
    sshTerminals: Math.max(
      plainSshTerminalTargetIds().length,
      hasPlainSshTerminalSessions() ? 1 : 0
    ),
    workingChats: stoppedChats.filter(
      ({ sessionId }) =>
        reads?.agentStarting(sessionId) || isChatWorking(statusByChat.get(sessionId), now)
    ).length
  }
}

/** Finished chats and chats waiting for an answer lose no work; a chat with no status yet might. */
function isChatWorking(row: AgentStatusIpcPayload | undefined, now: number): boolean {
  if (!row) {
    return true
  }
  const working =
    row.state === 'working' || row.subagents?.some(({ state }) => state === 'working') === true
  return (
    working &&
    isAgentStatusFresh(
      {
        updatedAt: row.receivedAt,
        evidenceObservedAt: row.evidenceObservedAt,
        restoredUnconfirmed: row.restoredUnconfirmed,
        ...(row.structuredHost === 'owned' ? { structuredHostOwned: true as const } : {})
      },
      now
    )
  )
}
