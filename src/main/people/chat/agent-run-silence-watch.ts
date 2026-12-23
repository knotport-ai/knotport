import { AGENT_RUN_LEASE_GRACE_MS } from '../../../shared/conversations/agent-run-state'
import type { ActiveAgentRunView } from '../../../shared/conversations/chat-view'

/**
 * Two server leases. A working host renews its lease every 15 seconds and every renewal is announced,
 * but nothing announces a lease that lapsed because the host went away. Counted from when this
 * computer last heard of the run, so its clock need not agree with the server's. A run whose lease is
 * known is given up on as soon as that lapses.
 */
const AGENT_RUN_SILENCE_LIMIT_MS = 90_000

function silenceLimit({ leaseExpiresAt }: ActiveAgentRunView): number {
  return leaseExpiresAt == null
    ? AGENT_RUN_SILENCE_LIMIT_MS
    : Math.min(
        AGENT_RUN_SILENCE_LIMIT_MS,
        Math.max(0, leaseExpiresAt + AGENT_RUN_LEASE_GRACE_MS - Date.now())
      )
}

/** Reports a claimed or working run that nothing was heard of for too long. */
export class AgentRunSilenceWatch {
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>()

  constructor(private readonly onSilent: (run: ActiveAgentRunView) => void) {}

  heard(run: ActiveAgentRunView): void {
    this.stop(run.runId)
    if (run.state !== 'claimed' && run.state !== 'working') {
      return
    }
    const timer = setTimeout(() => {
      this.timers.delete(run.runId)
      this.onSilent(run)
    }, silenceLimit(run))
    timer.unref?.()
    this.timers.set(run.runId, timer)
  }

  stop(runId: string): void {
    clearTimeout(this.timers.get(runId))
    this.timers.delete(runId)
  }

  clear(): void {
    for (const runId of this.timers.keys()) {
      this.stop(runId)
    }
  }
}
