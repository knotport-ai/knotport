import { PrioritySemaphore } from '../../../shared/concurrency/priority-semaphore'
import type { AtRestCommandDemand } from '../../native-chat/agent-session-wire/options/at-rest-command-demand'
export class AcpCommandAdmission {
  private readonly pool = new PrioritySemaphore(2)
  private admitted = 0
  async acquire(demand: AtRestCommandDemand, signal: AbortSignal): Promise<() => void> {
    if (!demand.independent && this.admitted >= 34) {
      throw new Error('ACP command discovery busy')
    }
    let countedLegacy = !demand.independent
    if (countedLegacy) {
      this.admitted++
    }
    let release: () => void
    try {
      release = await demand.acquire(this.pool, signal)
      if (countedLegacy && demand.independent) {
        this.admitted--
        countedLegacy = false
      }
    } catch (error) {
      if (countedLegacy) {
        this.admitted--
      }
      throw error
    }
    const releasePermit = release
    return () => {
      if (countedLegacy) {
        this.admitted--
      }
      releasePermit()
    }
  }
}
