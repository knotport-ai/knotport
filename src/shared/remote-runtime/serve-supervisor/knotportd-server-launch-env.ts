import { KNOTPORTD_IDLE_TIMEOUT_ENV } from '../knotportd-lifecycle/knotportd-idle-exit'
import { KNOTPORTD_MANAGED_ACTIVATION_ROOT_ENV } from './knotportd-managed-launch-env'

/** WSL-host launch marker; SSH guests and WSLg retain their original PATH. */
export const KNOTPORTD_WSL_HOST_ENV = 'KNOTPORT_WSL_KNOTPORTD_HOST'

/** Desktop-provided registry ID; guests cannot read it themselves. */
export const KNOTPORTD_WSL_DISTRO_GUID_ENV = 'KNOTPORT_WSL_DISTRO_GUID'

/** The AppImage file `knotport serve` runs from: knotportd's slot has no Electron, so its browser helper launches this. */
export const KNOTPORT_SERVE_APPIMAGE_ENV = 'KNOTPORT_SERVE_APPIMAGE'

/**
 * What a client puts in a server's launch env. A user's own `knotportd` started from one of the
 * server's shells is not that server, so every pane scrubs these.
 */
export const KNOTPORTD_SERVER_LAUNCH_ENV_KEYS = [
  // Not client-managed.
  KNOTPORTD_MANAGED_ACTIVATION_ROOT_ENV,
  // Keeps the default idle window.
  KNOTPORTD_IDLE_TIMEOUT_ENV,
  // Not a WSL host: no migration capabilities, no /mnt/c refusal, no account-push wait.
  KNOTPORTD_WSL_HOST_ENV,
  KNOTPORTD_WSL_DISTRO_GUID_ENV,
  // A user's own knotportd must look up its own installed app.
  KNOTPORT_SERVE_APPIMAGE_ENV
] as const
