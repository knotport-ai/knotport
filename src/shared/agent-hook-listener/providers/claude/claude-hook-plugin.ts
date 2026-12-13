/** Knotport's Claude status hooks as a plugin folder, for a Claude whose config folder Knotport never hooked. */
export const CLAUDE_HOOK_PLUGIN_DIR_ENV = 'KNOTPORT_CLAUDE_HOOK_PLUGIN_DIR'

export const CLAUDE_HOOK_PLUGIN_NAME = 'knotport-status-hooks'

// Base64 of the fixed `$ProgressPreference='SilentlyContinue'; ` lead every Knotport -EncodedCommand hook starts with.
const KNOTPORT_ENCODED_HOOK_LEAD =
  'JABQAHIAbwBnAHIAZQBzAHMAUAByAGUAZgBlAHIAZQBuAGMAZQA9ACcAUwBpAGwAZQBuAHQAbAB5AEMAbwBuAHQAaQBuAHUAZQAnADsA'

/** Matches any Knotport-managed hook command in a settings file: script paths with either separator (JSON-escaped), the native .exe, encoded PowerShell. */
export const CLAUDE_MANAGED_HOOK_COMMAND_PATTERN = String.raw`\.knotport.{1,2}agent-hooks|knotport-agent-hook\.exe|-EncodedCommand ${KNOTPORT_ENCODED_HOOK_LEAD}`
