/**
 * The team that signed this release, compiled in from the variable that selects its certificate.
 * One string, so packaging can find in the bundle the same value this file reads:
 * verify-release-build-stamp.cjs.
 */
const TEAM_STAMP = `knotport-signing-team:${typeof KNOTPORT_MAC_TEAM_ID === 'undefined' ? null : KNOTPORT_MAC_TEAM_ID}`

export function compiledSigningTeam(): string | null {
  const team = TEAM_STAMP.slice(TEAM_STAMP.indexOf(':') + 1)
  return /^[A-Z0-9]{10}$/.test(team) ? team : null
}
