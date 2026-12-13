import { getAppEnvironment, hasAppEnvironment } from '../app-lifecycle/app-environment'

export function getKnotportCliCommandNameForPlatform(platform: NodeJS.Platform): string {
  if (platform === 'linux') {
    return 'knotport-ide'
  }
  if (platform === 'win32') {
    return 'knotport.cmd'
  }
  return 'knotport'
}

/** The GNOME-conflict `knotport-ide` rename is desktop-only: SSH relays and headless Knotport servers put plain `knotport` on PATH. */
export function skipsLinuxKnotportCliRename(isRemote: boolean | undefined): boolean {
  if (isRemote) {
    return true
  }
  // Only a headless server publishes its own launcher; Windows ones (WSL launches) keep the rename.
  const launcher = hasAppEnvironment() ? getAppEnvironment().getCliLauncherPath?.() : null
  return launcher?.endsWith('/knotport') ?? false
}
