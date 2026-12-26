const DISMISSED_KEY_PREFIX = 'knotport-account.sidebar-invite.dismissed.'

/** Whether this profile hid the sidebar's account card, leaving only its Sign in pill. */
export function isSidebarAccountInviteDismissed(profileId: string): boolean {
  try {
    return localStorage.getItem(DISMISSED_KEY_PREFIX + profileId) === '1'
  } catch {
    return false
  }
}

export function rememberSidebarAccountInviteDismissed(profileId: string): void {
  try {
    localStorage.setItem(DISMISSED_KEY_PREFIX + profileId, '1')
  } catch {
    // Keep the card hidden for this visit when storage is unavailable.
  }
}
