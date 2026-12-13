import { isTauriShellRuntime } from '@/web/preload-api/tauri-transport'
import { readDesktopHostCapability } from './desktop-host-capability'

export function isWebClientLocation(): boolean {
  if (typeof window === 'undefined') {
    return false
  }
  // Guard partial window.location: launch routing swallows throws, otherwise turning missing locations into silent failures.
  const pathname = (window as { location?: { pathname?: unknown } }).location?.pathname
  return (
    Boolean((window as unknown as { __KNOTPORT_WEB_CLIENT__?: boolean }).__KNOTPORT_WEB_CLIENT__) ||
    (typeof pathname === 'string' && pathname.endsWith('/web-index.html'))
  )
}

/** True only for a remote browser client — false for both Electron and Tauri local desktop. */
export function isRemoteWebClientLocation(): boolean {
  return isWebClientLocation() && !isTauriShellRuntime()
}

/** Desktop-only UI gate: the Tauri shell on its own knotportd declares the desktop capability; a remote browser never does.
 *  Renderers without a declaring host (the Electron desktop bundle, tests, fixtures) are desktop unless served as the web client. */
export function isLocalDesktopHost(): boolean {
  return !isWebClientLocation() || readDesktopHostCapability() === true
}
