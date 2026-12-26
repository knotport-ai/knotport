// What a row in a bot's activity draws for how its work stands, and whether that is still going.
import type { AgentDotState } from '../agent-dot-state'
import { getToneForAutomationRunStatus } from '../automation-last-run'
import type { AutomationRunStatus } from '../automations/history/automation-run'

/** The dot a run's own status draws, for a run row without a chat status to show. */
export function automationRunDot(status: AutomationRunStatus): AgentDotState {
  switch (getToneForAutomationRunStatus(status)) {
    case 'running':
      return 'working'
    case 'succeeded':
      return 'done'
    case 'failed':
      return 'failed'
    case 'skipped':
    case 'never':
    case 'unknown':
      return 'idle'
  }
}

/** Still going, or waiting on someone: everything else is finished. */
export function isLiveDot(dot: AgentDotState): boolean {
  return dot === 'working' || dot === 'monitoring' || dot === 'blocked' || dot === 'waiting'
}
