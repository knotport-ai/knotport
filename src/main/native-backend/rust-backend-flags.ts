export const RUST_GIT_ENV_VAR = 'KNOTPORT_RUST_GIT'
export const RUST_JOURNAL_ENV_VAR = 'KNOTPORT_RUST_JOURNAL'
export const RUST_DAEMON_BIN_ENV_VAR = 'KNOTPORT_RUST_DAEMON_BIN'

const DISABLED_FLAG_VALUES = new Set(['0', 'false', 'off', 'no'])
const ENABLED_FLAG_VALUES = new Set(['1', 'true', 'on', 'yes'])

function parseBooleanEnvFlag(raw: string | undefined, defaultValue: boolean): boolean {
  if (raw === undefined) {
    return defaultValue
  }
  const normalized = raw.trim().toLowerCase()
  if (normalized.length === 0) {
    return defaultValue
  }
  if (DISABLED_FLAG_VALUES.has(normalized)) {
    return false
  }
  if (ENABLED_FLAG_VALUES.has(normalized)) {
    return true
  }
  return defaultValue
}

/**
 * Whether read-only Git hot paths may route through `knotport-git` in `knotportd-rs`.
 * Enabled by default when the binary is available; set `KNOTPORT_RUST_GIT=0` or `false` to force legacy `git` CLI.
 */
export function isRustGitEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return parseBooleanEnvFlag(env[RUST_GIT_ENV_VAR], true)
}

/**
 * Whether journal batch writes and paginated window reads may route through `knotport-journal` in `knotportd-rs`.
 * Enabled by default when the binary is available; set `KNOTPORT_RUST_JOURNAL=0` or `false` to force legacy `node:sqlite`.
 */
export function isRustJournalEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return parseBooleanEnvFlag(env[RUST_JOURNAL_ENV_VAR], true)
}

/** Observe only. There is no enforcing mode. */
export function orchestrationShadowSupervisor(env: NodeJS.ProcessEnv = process.env): boolean {
  return parseBooleanEnvFlag(env.KNOTPORT_ORCHESTRATION_SHADOW_SUPERVISOR, true)
}
