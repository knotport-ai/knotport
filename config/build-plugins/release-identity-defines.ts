/**
 * Constants that say which release this is. Official CI alone injects KNOTPORT_BUILD_IDENTITY
 * (stable|rc|nightly); other builds substitute literal null. Declarations live in
 * src/types/build-constants.d.ts.
 */
export function releaseIdentityDefines(env: Record<string, string | undefined>): {
  KNOTPORT_BUILD_IDENTITY: string
  KNOTPORT_MAC_TEAM_ID: string
  KNOTPORT_NIGHTLY_OWNER_HARDENING: string
} {
  const identity = env.KNOTPORT_BUILD_IDENTITY ?? ''
  // The team that signs the release, from the same variable that selects its certificate.
  const team = identity === 'stable' ? (env.APPLE_TEAM_ID?.trim() ?? '') : ''
  return {
    KNOTPORT_BUILD_IDENTITY: ['stable', 'rc', 'nightly'].includes(identity)
      ? JSON.stringify(identity)
      : 'null',
    KNOTPORT_MAC_TEAM_ID: /^[A-Z0-9]{10}$/.test(team) ? JSON.stringify(team) : 'null',
    KNOTPORT_NIGHTLY_OWNER_HARDENING: String(
      identity === 'nightly' && env.KNOTPORT_NIGHTLY_OWNER_HARDENING === '1'
    )
  }
}
