/** A window attached to another computer's desktop cannot reach invites, so it offers none. */
export function invitesOffered(): boolean {
  return window.api?.app?.attachedDesktop !== true
}
