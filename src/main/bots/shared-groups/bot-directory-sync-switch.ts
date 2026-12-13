// Import-free so diagnostics can read the switch without loading the directory sync.
export const BOT_DIRECTORY_SYNC_ENV = 'KNOTPORT_BOT_DIRECTORY_SYNC'
export const CANONICAL_BOT_HOST_KEY_ENV = 'KNOTPORT_CANONICAL_BOT_HOST_KEY_ID'

/** `off` keeps this host's bots out of the cloud directory, e.g. a profile copy running beside the app that owns them. */
export function botDirectorySyncOff(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[BOT_DIRECTORY_SYNC_ENV]?.trim().toLowerCase() === 'off'
}
