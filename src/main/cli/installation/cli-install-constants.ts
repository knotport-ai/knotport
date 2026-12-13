export const DEFAULT_MAC_COMMAND_PATH = '/usr/local/bin/knotport'
export const DEV_COMMAND_NAME = 'knotport-dev'
export const LEGACY_LINUX_COMMAND_NAME = 'knotport'
export const DEV_LAUNCHER_DIR = ['cli', 'bin'] as const
// Cold PowerShell start plus the WM_SETTINGCHANGE broadcast exceeded 5 s on low-spec machines.
export const WINDOWS_PATH_WRITE_TIMEOUT_MS = 15_000
