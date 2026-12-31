// Whether an agent of its own is at work in a workspace no worker was sent to. Only a reported agent
// counts: a terminal's title can animate with no agent in it.
import type { AgentStatusEntry } from '../agent-status/contracts/agent-status-types'
import { isAgentStatusFresh } from '../agent-status/contracts/agent-status-freshness'

/** The agent works, or waits on the owner. A wait outlasts the freshness window while its terminal
 *  runs: a question stays silent until it is answered. */
export function isBotAgentAtWork(
  agent: Pick<AgentStatusEntry, 'state' | 'restoredUnconfirmed'> &
    Parameters<typeof isAgentStatusFresh>[0],
  now: number,
  hasLiveTerminal: boolean
): boolean {
  if (agent.state === 'done') {
    return false
  }
  return (
    isAgentStatusFresh(agent, now) ||
    (agent.state !== 'working' && hasLiveTerminal && agent.restoredUnconfirmed !== true)
  )
}
