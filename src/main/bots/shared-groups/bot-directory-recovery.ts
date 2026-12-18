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
  const stopResume = (ports.onSystemResume ?? onSystemResume)(() => {
    reachable = null
    void directory.recover().catch(() => undefined)
  })
  return {
    /** Feed every chat snapshot. Only the offline-to-online edge triggers a pass. */
    observeChat(snapshot: ChatSnapshot): void {
      const next = snapshot.status === 'ready' ? snapshot.reachable : null
      if (reachable === false && next === true) {
        void directory.recover().catch(() => undefined)
      }
      reachable = next
    },
    dispose(): void {
      stopResume()
    }
  }
}
