// A turn that failed while this whole host is offline stays on its agent: no other agent can reach
// its service either, and one started now would fail even its sign-in refresh. Knotport checks the
// network again on a backoff, and as soon as the host wakes, then retries on that agent.

import { hostNetworkOffline } from '../../network/host-network-offline'
import { onSystemResume } from '../../power/system-power-lifecycle'

/** Waits between network checks; the last one repeats until the host is back. */
export const OFFLINE_RECHECK_DELAYS_MS: readonly number[] = [5_000, 15_000, 60_000]

export type HostOfflineWatch = {
  offline?: () => Promise<boolean>
  onResume?: (listener: () => void) => () => void
}

/** Whether this host can't reach the network now, the reading failover waits on. */
export function hostIsOffline(watch: HostOfflineWatch = {}): Promise<boolean> {
  // A check that can't tell is no outage.
  return (watch.offline ?? (() => hostNetworkOffline()))().catch(() => false)
}

/** Runs `retry` once the host reaches the network again; the result stops waiting. */
export function retryWhenHostOnline(retry: () => void, watch: HostOfflineWatch = {}): () => void {
  let checks = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let checking = false
  let stopped = false
  const stopResume = (watch.onResume ?? onSystemResume)(() => void check())
  schedule()
  return stop

  function stop(): void {
    stopped = true
    clearTimeout(timer)
    stopResume()
  }
  function schedule(): void {
    const delay = OFFLINE_RECHECK_DELAYS_MS[Math.min(checks, OFFLINE_RECHECK_DELAYS_MS.length - 1)]
    checks += 1
    timer = setTimeout(() => void check(), delay)
    timer.unref?.()
  }
  async function check(): Promise<void> {
    if (stopped || checking) {
      return
    }
    checking = true
    clearTimeout(timer)
    const offline = await hostIsOffline(watch)
    checking = false
    if (stopped) {
      return
    }
    if (offline) {
      schedule()
      return
    }
    stop()
    retry()
  }
}
