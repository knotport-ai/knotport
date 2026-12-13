/** How this copy of Knotport was installed; decides the last step the user takes to delete the app. */
export type KnotportUninstallInstallKind =
  | 'mac-app'
  | 'mac-homebrew'
  | 'windows-installer'
  | 'linux-appimage'
  | 'linux-package'
  | 'unknown'

/** One part of the cleanup, run in this order. */
export type KnotportUninstallStep =
  | 'agent-hooks'
  | 'cli-command'
  | 'background-service'
  | 'hook-scripts'
  | 'ssh-hosts'
  | 'terminal-daemon'

export const KNOTPORT_UNINSTALL_STEPS: readonly KnotportUninstallStep[] = [
  'agent-hooks',
  'cli-command',
  'background-service',
  'hook-scripts',
  'ssh-hosts',
  // Last, so no other step depends on it; it ends the user's open terminals.
  'terminal-daemon'
]

/**
 * `kept-shared`: another Knotport build still uses it, so it stays.
 * `needs-user`: Knotport can't do it from here (an offline SSH host); the entry names what to run.
 */
export type KnotportUninstallEntryState =
  | 'present'
  | 'removed'
  | 'kept-shared'
  | 'needs-user'
  | 'error'

/** A file Knotport changes; `knotportData` is set when it sits in Knotport's own data folder. */
export type KnotportUninstallPath = {
  /** The full path, with the home folder shown as `~`. */
  path: string
  /** `relative` is the part after the account home or the data folder. */
  knotportData: { kind: 'codex-account' | 'app-data'; relative: string } | null
}

export type KnotportUninstallAgentEntry = {
  agent: string
  /** Every file Knotport changes or deletes for this agent. */
  paths: KnotportUninstallPath[]
  state: KnotportUninstallEntryState
  /** One short line, e.g. "Permission denied". */
  detail: string | null
}

export type KnotportUninstallHostEntry = {
  hostId: string
  label: string
  connected: boolean
  state: KnotportUninstallEntryState
  detail: string | null
}

export type KnotportUninstallSimpleEntry = {
  /** What the row shows on the right: a path, a command name, or a service label. */
  location: string
  state: KnotportUninstallEntryState
  detail: string | null
}

/** What would change, and after a step runs, what did. Steps with nothing to do are null or empty. */
export type KnotportUninstallPlan = {
  installKind: KnotportUninstallInstallKind
  agents: KnotportUninstallAgentEntry[]
  cliCommand: (KnotportUninstallSimpleEntry & { commandName: string }) | null
  backgroundService: KnotportUninstallSimpleEntry | null
  hookScripts: KnotportUninstallSimpleEntry | null
  hosts: KnotportUninstallHostEntry[]
  /** This machine's terminal daemon, present only while one is running; stopping it ends open terminals. */
  terminalDaemon: KnotportUninstallSimpleEntry | null
  /** Set when another Knotport build (stable, RC or dev) still uses the shared hooks. */
  otherKnotportBuildName: string | null
  /** The app bundle, AppImage or install folder to reveal, when there is one. */
  appPath: string | null
  /** The command that deletes the app when the OS needs one (Homebrew, apt, dnf). */
  removeAppCommand: string | null
}

export type KnotportUninstallRunStepArgs = {
  step: KnotportUninstallStep
  /** Retry only these agents or hosts. */
  only?: string[]
}

export type KnotportUninstallFinishAction = 'quit' | 'reveal-app' | 'open-windows-uninstaller'
