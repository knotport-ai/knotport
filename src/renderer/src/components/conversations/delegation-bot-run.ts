// What a bot is doing about work handed to it, told by its run: a request nobody has picked up, one that
// waits for the bot's owner and one being worked on all read as `requested` or `accepted` otherwise.
import { useCallback } from 'react'
import type { ActiveAgentRunView } from '../../../../shared/conversations/chat-view'
import type { DelegationView } from '../../../../shared/conversations/delegation-wire'
import { isAgentRunLeaseLapsed } from '../../../../shared/conversations/agent-run-state'
import { OWNER_APPROVAL_STEP_LABEL } from '../../../../shared/conversations/agent-run-wire'
import { useChatAgentRuns } from '../people/use-chat-agent-runs'
import { useStopAgentRun } from '../people/use-stop-agent-run'

export type DelegationBotPhase =
  | 'waiting-for-host'
  | 'host-offline'
  | 'waiting-for-approval'
  | 'working'

export function delegationBotPhase(
  delegation: Pick<DelegationView, 'state'>,
  run: Pick<ActiveAgentRunView, 'state' | 'stepLabel' | 'leaseExpiresAt'> | null
): DelegationBotPhase {
  if (!run) {
    // Its run may not be heard of yet, or its server may not say which run is whose.
    return delegation.state === 'requested' ? 'waiting-for-host' : 'working'
  }
  if (run.state === 'offline' || isAgentRunLeaseLapsed(run)) {
    return 'host-offline'
  }
  if (run.state === 'queued') {
    return 'waiting-for-host'
  }
  return run.stepLabel?.trim() === OWNER_APPROVAL_STEP_LABEL ? 'waiting-for-approval' : 'working'
}

/** The live run on a delegation to a bot, and stopping it where the viewer may. Only a run that names the
 *  delegation counts: another run of the same bot is someone else's work. */
export function useDelegationBotRun(delegation: DelegationView): {
  botPhase: DelegationBotPhase
  botStepLabel: string | null
  botStartedAt: number | null
  onStopBot: (() => Promise<void>) | undefined
  stopping: boolean
} {
  const runs = useChatAgentRuns(delegation.conversationId)
  const run =
    delegation.toKind === 'bot'
      ? (runs.find((entry) => entry.delegationId === delegation.id) ?? null)
      : null
  const { canStop, stopping, stop } = useStopAgentRun(run)
  const onStopBot = useCallback(() => stop(), [stop])
  return {
    botPhase: delegationBotPhase(delegation, run),
    botStepLabel: run?.stepLabel ?? null,
    botStartedAt: run?.startedAt ?? null,
    onStopBot: canStop ? onStopBot : undefined,
    stopping
  }
}
