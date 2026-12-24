import type { AppState } from '@/store/types'
import { useMessageCounts } from './unread/message-counts'

/** The user's per-worktree "Mute Notifications" choice. Unlike sidebar-filter muting, this
 *  silences only interruptions (banner, sound, push, tray dot); unread state still updates. A bot muted on
 *  any device is silent here too. */
export function isWorktreeNotificationDeliveryMuted(
  state: Pick<AppState, 'notificationsMutedByWorktree'>,
  workspaceId: string
): boolean {
  return (
    state.notificationsMutedByWorktree?.[workspaceId] === true ||
    useMessageCounts.getState().mutedHomes.has(workspaceId)
  )
}
