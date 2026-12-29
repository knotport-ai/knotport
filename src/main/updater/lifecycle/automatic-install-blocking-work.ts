import { isAgentStatusFresh } from '../../../shared/agent-status/contracts/agent-status-freshness'
import type { AgentStatusIpcPayload } from '../../../shared/agent-status/contracts/agent-status-ipc-payload'
import { structuredAgentSessionIdFromTabId } from '../../../shared/agent-session/view/structured-agent-session-tab-id'
import { isInternalBotSessionId } from '../../../shared/bots/bot-internal-session'
import {
  busyInProcessTerminalPtyIds,
  hasInProcessTerminalSessions
} from '../../ipc/pty/provider/kill-all'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { workerStartsInFlight } from '../../runtime/rpc/methods/orchestration/worker/start/readiness/worker-start-waits'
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
  /** Workers the terminal daemon keeps only once they are ready. */
  startingWorkers: number
}

/** Work a public update restart would cut off. Agents the terminal daemon keeps and shells idle at
 *  their prompt are not listed. */
export function readPublicRestartBlockers(
  agentStatuses: readonly AgentStatusIpcPayload[],
  now = Date.now()
): PublicRestartBlockers {
  const host = getStructuredAgentSessionHost()
  const reads = host?.reads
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
    inProcessTerminals: busyInProcessTerminalPtyIds().length,
    // A closing terminal has left the target list but still ends with this process.
    sshTerminals: Math.max(
      plainSshTerminalTargetIds().length,
      hasPlainSshTerminalSessions() ? 1 : 0
    ),
    workingChats: stoppedChats.filter(({ sessionId }) => {
      const row = statusByChat.get(sessionId)
      // A bot's own background runs (scans, look-arounds, dreams) publish no status row, so none is no evidence.
      if (!row && isInternalBotSessionId(sessionId, host?.deps?.isInternalBotSession)) {
        return false
      }
      return reads?.agentStarting(sessionId) || isChatWorking(row, now)
    }).length,
    startingWorkers: workerStartsInFlight()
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
