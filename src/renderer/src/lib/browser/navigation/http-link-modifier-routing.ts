/** Shift traditionally forces system browser; the inversion setting instead chooses the other destination when system is already default. */
export function resolveModifierRouting(
  modifierHeld: boolean,
  openLinksInApp: boolean,
  modifierInverts: boolean
): { wantsKnotport: boolean; wantsSystemBrowser: boolean } {
  if (!modifierHeld) {
    return { wantsKnotport: false, wantsSystemBrowser: false }
  }
  if (!modifierInverts) {
    return { wantsKnotport: false, wantsSystemBrowser: true }
  }
  return { wantsKnotport: !openLinksInApp, wantsSystemBrowser: openLinksInApp }
}
