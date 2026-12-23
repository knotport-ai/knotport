import type { ActiveAgentRunView } from '../../../shared/conversations/chat-view'

/**
 * Two server leases. A working host renews its lease every 15 seconds and every renewal is announced,
 * but nothing announces a lease that lapsed because the host went away. Counted from when this
 * computer last heard of the run, so its clock need not agree with the server's.
 */
const AGENT_RUN_SILENCE_LIMIT_MS = 90_000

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
    }, AGENT_RUN_SILENCE_LIMIT_MS)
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
