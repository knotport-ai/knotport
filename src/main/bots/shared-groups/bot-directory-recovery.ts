import type { ChatSnapshot } from '../../../shared/conversations/chat-view'
import { onSystemResume } from '../../power/system-power-lifecycle'

type RecoverableDirectory = { recover: () => Promise<void> }

/**
 * Environment changes that make a failed registration stale. The directory itself retries on a
 * timer; these hooks shorten the wait when the cause is known to have cleared.
 */
export function installBotDirectoryRecovery(
  directory: RecoverableDirectory,
  ports: { onSystemResume?: (listener: () => void) => () => void } = {}
) {
  let reachable: boolean | null = null
  let realtime: boolean | null = null
  const stopResume = (ports.onSystemResume ?? onSystemResume)(() => {
    // Preserve pre-sleep reachability so a post-wake Wi-Fi/realtime drop and reconnect still triggers recovery.
    void directory.recover().catch(() => undefined)
  })
  return {
    /** Feed every chat snapshot. HTTP recovery or a realtime reconnect triggers a pass. */
    observeChat(snapshot: ChatSnapshot): void {
      const next = snapshot.status === 'ready' ? snapshot.reachable : null
      const nextRealtime = snapshot.status === 'ready' ? snapshot.realtimeConnected : null
      const recovered =
        (reachable === false && next === true) || (realtime === false && nextRealtime === true)
      reachable = next
      if (nextRealtime !== false || realtime !== null) {
        realtime = nextRealtime
      }
      if (recovered) {
        void directory.recover().catch(() => undefined)
      }
    },
    dispose(): void {
      stopResume()
    }
  }
}
