import { delimiter, win32 as pathWin32 } from 'node:path'
import { resolveWindowsShellStartupFamily } from '../../../shared/shell/launch/windows-terminal-shell'
import { stripAnsiEscapeSequences } from '../../../shared/terminal/protocol/escape/ansi-escape-sequences'

export const SHELL_PATH_DELIMITER = '__KNOTPORT_SHELL_PATH__'
export const SHELL_PRIVACY_ENV_DELIMITER = '__KNOTPORT_PRIVACY_ENV__'

export const SHELL_PRIVACY_ENV_VARS = [
  'DO_NOT_TRACK',
  'KNOTPORT_DIAGNOSTICS_DISABLED',
  'KNOTPORT_TELEMETRY_DISABLED'
] as const

export type ShellPrivacyEnvVar = (typeof SHELL_PRIVACY_ENV_VARS)[number]

export function parseCapturedPrivacyEnv(
  stdout: string
): Partial<Record<ShellPrivacyEnvVar, string>> {
  const cleaned = stripAnsiEscapeSequences(stdout)
  const first = cleaned.indexOf(SHELL_PRIVACY_ENV_DELIMITER)
  if (first === -1) {
    return {}
  }
  const second = cleaned.indexOf(
    SHELL_PRIVACY_ENV_DELIMITER,
    first + SHELL_PRIVACY_ENV_DELIMITER.length
  )
  if (second === -1) {
    return {}
  }
  const body = cleaned.slice(first + SHELL_PRIVACY_ENV_DELIMITER.length, second)
  const allowed = new Set<string>(SHELL_PRIVACY_ENV_VARS)
  const captured: Partial<Record<ShellPrivacyEnvVar, string>> = {}
  for (const line of body.split(/\r?\n/)) {
    const eq = line.indexOf('=')
    if (eq <= 0) {
      continue
    }
    const key = line.slice(0, eq).trim()
    const value = line.slice(eq + 1).trim()
    if (allowed.has(key) && value.length > 0) {
      captured[key as ShellPrivacyEnvVar] = value
    }
  }
  return captured
}

export function parseCapturedPath(stdout: string, pathDelimiter: string): string[] {
  // Why: rc-file banners and colored prompts can leak escapes into the captured output.
  const cleaned = stripAnsiEscapeSequences(stdout)
  const first = cleaned.indexOf(SHELL_PATH_DELIMITER)
  if (first === -1) {
    return []
  }
  const second = cleaned.indexOf(SHELL_PATH_DELIMITER, first + SHELL_PATH_DELIMITER.length)
  if (second === -1) {
    return []
  }
  const value = cleaned.slice(first + SHELL_PATH_DELIMITER.length, second).trim()
  if (!value) {
    return []
  }
  // Preserve first-match-wins shell order while deduplicating.
  return [
    ...new Set(
      value
        .split(pathDelimiter)
        .map((s) => s.trim())
        .filter(Boolean)
    )
  ]
}

/** Own session on POSIX so an `-i` probe can't take the launching terminal's foreground; Windows `detached` opens a console. */
export function shellProbeDetached(): boolean {
  return process.platform !== 'win32'
}

/** Build the login PATH probe in the selected shell's native syntax. */
export function shellPathProbe(shell: string): {
  args: string[]
  pathDelimiter: string
  detached: boolean
} {
  return { ...shellPathProbeCommand(shell), detached: shellProbeDetached() }
}

function shellPathProbeCommand(shell: string): { args: string[]; pathDelimiter: string } {
  if (process.platform !== 'win32') {
    if (pathWin32.basename(shell).toLowerCase() === 'nu') {
      // Nushell stores PATH as a list; POSIX quoting would print a literal.
      const command = [
        `print -n '${SHELL_PATH_DELIMITER}';`,
        'print -n ($env.PATH | str join (char esep));',
        `print -n '${SHELL_PATH_DELIMITER}';`,
        `print -n '${SHELL_PRIVACY_ENV_DELIMITER}';`,
        `print -n $"DO_NOT_TRACK=($env.DO_NOT_TRACK? | default '')\\nKNOTPORT_DIAGNOSTICS_DISABLED=($env.KNOTPORT_DIAGNOSTICS_DISABLED? | default '')\\nKNOTPORT_TELEMETRY_DISABLED=($env.KNOTPORT_TELEMETRY_DISABLED? | default '')";`,
        `print -n '${SHELL_PRIVACY_ENV_DELIMITER}'`
      ].join(' ')
      // Retain interactive login flags for $nu.is-interactive rc behavior.
      return { args: ['-ilc', command], pathDelimiter: delimiter }
    }
    const command =
      `printf '%s' '${SHELL_PATH_DELIMITER}'; printf '%s' "$PATH"; ` +
      `printf '%s' '${SHELL_PATH_DELIMITER}'; ` +
      `printf '%s' '${SHELL_PRIVACY_ENV_DELIMITER}'; ` +
      `printf 'DO_NOT_TRACK=%s\\nKNOTPORT_DIAGNOSTICS_DISABLED=%s\\nKNOTPORT_TELEMETRY_DISABLED=%s' ` +
      `"\${DO_NOT_TRACK:-}" "\${KNOTPORT_DIAGNOSTICS_DISABLED:-}" "\${KNOTPORT_TELEMETRY_DISABLED:-}"; ` +
      `printf '%s' '${SHELL_PRIVACY_ENV_DELIMITER}'`
    return { args: ['-ilc', command], pathDelimiter: delimiter }
  }
  if (resolveWindowsShellStartupFamily(shell) === 'posix') {
    // Native children cannot resolve Git Bash /c/... PATH entries.
    const command =
      `printf '%s' '${SHELL_PATH_DELIMITER}'; cygpath -wp "$PATH"; ` +
      `printf '%s' '${SHELL_PATH_DELIMITER}'`
    return { args: ['-ilc', command], pathDelimiter: ';' }
  }
  const command =
    `[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); ` +
    `[Console]::Write('${SHELL_PATH_DELIMITER}'); [Console]::Write($env:Path); ` +
    `[Console]::Write('${SHELL_PATH_DELIMITER}')`
  // Load profiles to capture user configuration; do not pass NoProfile.
  return { args: ['-NoLogo', '-Command', command], pathDelimiter: ';' }
}
