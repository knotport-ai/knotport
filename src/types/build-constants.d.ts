// Official CI release builds inject stable|rc; contributor builds use null.
declare const KNOTPORT_BUILD_IDENTITY: 'stable' | 'rc' | 'nightly' | null
declare const KNOTPORT_NIGHTLY_OWNER_HARDENING: boolean

// Apple Developer team that signs the stable Mac release, from APPLE_TEAM_ID; null in other builds,
// which then never install updates by themselves.
declare const KNOTPORT_MAC_TEAM_ID: string | null

// CI supplies the diagnostics token endpoint; null disables upload in contributor builds.
// KNOTPORT_DIAGNOSTICS_TOKEN_URL overrides it for developers testing packaged builds against staging.
declare const KNOTPORT_DIAGNOSTICS_TOKEN_URL: string | null

// Public update CDN feed from KNOTPORT_UPDATE_CDN_URL at build time; null keeps the default,
// `off` leaves updates on GitHub Releases alone.
declare const KNOTPORT_UPDATE_CDN_URL: string | null

// Full commit the build was made from (`git rev-parse HEAD`); official skill installs pin to it.
declare const KNOTPORT_BUILD_COMMIT: string
