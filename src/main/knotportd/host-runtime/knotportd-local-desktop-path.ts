// Hydrates login-shell PATH on local macOS/POSIX Tauri desktop launches so agent CLIs resolve reliably.
import { userInfo } from 'node:os'
import {
  hydrateShellPath,
  mergePathSegments
} from '../../startup/shell-environment/hydrate-shell-path'

/** Claude Code reads its macOS Keychain item by $USER; without it `claude auth status` reports signed out. */
export function ensureLocalDesktopUserIdentityEnv(env: NodeJS.ProcessEnv = process.env): void {
  if (process.platform === 'win32' || (env.USER && env.LOGNAME && env.HOME)) {
    return
  }
  let info: { username: string; homedir: string }
  try {
    info = userInfo()
  } catch {
    return
  }
  if (!env.USER && info.username) {
    env.USER = info.username
  }
  if (!env.LOGNAME && (env.USER || info.username)) {
    env.LOGNAME = env.USER || info.username
  }
  if (!env.HOME && info.homedir) {
    env.HOME = info.homedir
  }
}

export function hydrateLocalDesktopShellPath(): Promise<void> {
  if (process.env.KNOTPORT_TAURI_LOCAL_DESKTOP !== '1' || process.platform === 'win32') {
    return Promise.resolve()
  }
  ensureLocalDesktopUserIdentityEnv()
  return hydrateShellPath()
    .then((result) => {
      if (result.ok) {
        mergePathSegments(result.segments)
      }
    })
    .catch(() => undefined)
}
