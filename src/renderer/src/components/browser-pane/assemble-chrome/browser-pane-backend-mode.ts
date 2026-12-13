import { LOCAL_STREAM_REMOTE_ENVIRONMENT_ID } from '../../../../../shared/browser/browser-backend-mode'

type BrowserBackendWindowLike = {
  __KNOTPORT_TAURI__?: unknown
}

function isBrowserBackendWindowLike(value: unknown): value is BrowserBackendWindowLike {
  return value !== null && typeof value === 'object'
}

function readWindowTarget(candidate?: unknown): BrowserBackendWindowLike | null {
  if (isBrowserBackendWindowLike(candidate)) {
    return candidate
  }
  if (typeof window !== 'undefined' && isBrowserBackendWindowLike(window)) {
    return window
  }
  return null
}

export function isTauriBrowserRuntime(win?: unknown): boolean {
  const target = readWindowTarget(win)
  return Boolean(target?.__KNOTPORT_TAURI__)
}

export function isExternalChromiumBrowserMode(win?: unknown): boolean {
  return isTauriBrowserRuntime(win)
}

export function resolveBrowserPaneRuntimeEnvironmentId(
  pageRuntimeEnvironmentId: string | null,
  win?: unknown
): string | null {
  if (pageRuntimeEnvironmentId) {
    return pageRuntimeEnvironmentId
  }
  return isExternalChromiumBrowserMode(win) ? LOCAL_STREAM_REMOTE_ENVIRONMENT_ID : null
}
