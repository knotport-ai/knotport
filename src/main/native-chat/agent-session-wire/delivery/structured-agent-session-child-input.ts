import type { StructuredAgentSessionProviderChild } from '../host/structured-agent-session-host-types'
import type { StructuredAgentSessionObservedWork } from '../observations/structured-agent-session-observed-work'
import { structuredAgentSessionCommandRunning } from '../operations/structured-agent-session-command-turn'

/** Queue conversion and provider handoff use the same live child acceptance rule. */
export function structuredAgentSessionChildAcceptsInput(input: {
  child: StructuredAgentSessionProviderChild | null | undefined
  current: boolean
  stopping: boolean
  work: Pick<StructuredAgentSessionObservedWork, 'activeTurnId'> | null
}): boolean {
  return Boolean(
    input.current &&
    input.child?.phase === 'ready' &&
    !input.child.close &&
    !input.stopping &&
    !(input.work && structuredAgentSessionCommandRunning(input.work))
  )
}
