import { join } from 'node:path'

// Why `knotport-ide` on Linux: upstream used `orca-ide` because GNOME's Orca screen reader ships /usr/bin/orca;
// Knotport keeps the -ide name for its Linux packages.
export const LINUX_CLI_COMMAND_NAME = 'knotport-ide'

// Keep path-only callers independent of cli-installer's Electron dependency.
export function getBundledLauncherPath(
  platform: NodeJS.Platform,
  resourcesPath: string
): string | null {
  if (platform === 'darwin') {
    return join(resourcesPath, 'bin', 'knotport')
  }
  if (platform === 'linux') {
    return join(resourcesPath, 'bin', LINUX_CLI_COMMAND_NAME)
  }
  if (platform === 'win32') {
    return join(resourcesPath, 'bin', 'knotport.exe')
  }
  return null
}
