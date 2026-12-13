import { tuiAgentDisplayName } from '../../../../../shared/agent-launch/catalog/tui-agent-display-names'
import type { UsageLimitFacts } from './chat-worker-usage-limit-read'
import type { WorkerRequestError } from './worker-turn-stop-report'
import type { StopContext } from './worker-turn-stop-wording'

type ProviderFailover = NonNullable<WorkerRequestError['providerFailover']>

function agentName(agent: string): string {
  return tuiAgentDisplayName(agent) ?? agent
}

export function providerFailoverSubject(failover: ProviderFailover): string {
  return failover.to
    ? `Worker moved to ${agentName(failover.to)} after ${agentName(failover.from)} hit a limit`
    : `Worker is waiting out ${agentName(failover.from)}'s rate limiting`
}

/** Times are UTC: the coordinator may read them on another machine's clock. */
export function describeProviderFailover(failover: ProviderFailover): string {
  return failover.to
    ? `Knotport moved this worker from ${agentName(failover.from)} to ${agentName(failover.to)} with its conversation, and it continues there. Wait for it to report; don't start this task again.`
    : `Knotport retries this worker on ${agentName(failover.from)}${failover.retryAt !== undefined ? ` at ${new Date(failover.retryAt).toISOString()}` : ''}, and moves it to another agent if the rate limiting goes on. Wait for it to report; don't start this task again.`
}

/** Times are UTC: the coordinator may read them on another machine's clock. */
export function describeUsageLimitNextStep(
  limit: UsageLimitFacts | undefined,
  context: StopContext
): string[] {
  const at = (ms: number) => new Date(ms).toISOString()
  const move = `stop the worker with your Knotport CLI's \`orchestration worker-stop --dispatch ${context.dispatchId}\` and retry the task on another agent with \`orchestration worker-start --task ${context.taskId} --retry-of ${context.dispatchId} --agent <other>\``
  if (limit?.stalledSince !== undefined) {
    const expected =
      limit.promisedAt !== undefined
        ? `Knotport planned to continue it by ${at(limit.promisedAt)}`
        : 'Knotport planned to continue it once its account had room'
    const once = (more: boolean) =>
      more
        ? 'if it is still stopped 15 minutes after that, Knotport tells you once more.'
        : 'Knotport sends no further reminder.'
    const now = limit.cancelled
      ? 'A person cancelled its automatic continue, so Knotport will not continue it and sends no further reminder.'
      : limit.continuesAt !== undefined
        ? `It now plans to continue it at ${at(limit.continuesAt)}; ${once(limit.remindAt !== undefined)}`
        : limit.unconfirmed
          ? 'Knotport could not confirm a later continue for it, and sends no further reminder.'
          : 'It has not been able to, and sends no further reminder while this limit holds.'
    return [
      `It stopped on its usage limit at ${at(limit.stalledSince)}. ${expected}, but it is still stopped. ${now}`,
      `Stop and retry it on another agent, or wait. To retry, ${move}.`
    ]
  }
  if (limit?.continues) {
    const when =
      limit.continuesAt !== undefined
        ? `at ${at(limit.continuesAt)}, after the limit resets`
        : `once its account has room again (${limit.resetsAt !== undefined ? `the limit reported a reset at ${at(limit.resetsAt)}` : 'the agent gave no reset time'})`
    const check = limit.continuesAt !== undefined ? `after ${at(limit.continuesAt)}` : 'later'
    return [
      `Knotport continues this worker by itself ${when}. If it is still stopped ${check}, ${move}.`
    ]
  }
  const reset =
    limit?.resetsAt !== undefined
      ? `the limit resets at ${at(limit.resetsAt)}`
      : 'the agent gave no reset time'
  return [
    `Knotport has not scheduled a continue for this worker (${reset}). To move the task, ${move}, or wait until the limit resets.`
  ]
}
