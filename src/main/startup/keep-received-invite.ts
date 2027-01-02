import { INVITE_PENDING_CHANNEL } from '../../shared/invites/invite-view'
import type { mainProcessState } from './main-process-state'

/** Moves a received invite to disk, then tells the window one is waiting. */
export function keepReceivedInvite(
  state: Pick<typeof mainProcessState, 'deepLinks' | 'mainWindow' | 'pendingInvite'>
): void {
  const invite = state.deepLinks.consumeInvite()
  if (!invite) {
    return
  }
  void state.pendingInvite.save(invite)
  const window = state.mainWindow
  if (window && !window.isDestroyed()) {
    window.webContents.send(INVITE_PENDING_CHANNEL)
  }
}
