import type { PreloadApi } from '../../../../../preload/api-types'
import { forwardDesktopApi } from './forward-desktop-api'
import { loadServedDesktopChannels } from './electron-renderer-shim'
import { createTauriSystemLanguage } from './tauri-desktop-window'
import { startDesktopNativeRequests } from './desktop-native-requests'

type WebPreloadApi = {
  app?: Partial<PreloadApi['app']>
}
type AnyFunction = (...args: unknown[]) => unknown
type ApiObject = Record<string, unknown>

/** Shell-native members the Tauri window answers itself (window commands, shell and dialogs are
 *  Line B's overlay), before any channel is forwarded. */
export function applyTauriDesktopContract<T extends WebPreloadApi>(base: T): T {
  return {
    ...base,
    ...(base.app ? { app: { ...base.app, ...createTauriSystemLanguage() } } : {})
  }
}

// Namespaces knotportd serves the window (tauri-desktop-channels.ts and friends). Their calls made
// before forwarding lands wait for it, so a first snapshot is not a web stub's "off".
const DESKTOP_HOST_NAMESPACES = [
  'knotportProfiles',
  'profileCard',
  'people',
  'chat',
  'sharedBotApprovals',
  'skills',
  'speech',
  'voiceTranscribeAudio',
  'voiceGetCapabilities',
  'mobile',
  'diagnostics',
  'crashReports',
  'feedback',
  'developerPermissions',
  'terminalPreview',
  'workspaceSpace',
  'pet',
  'bitbucket',
  'rateLimits',
  'claudeAccounts',
  'codexAccounts',
  'minimaxCredentials',
  'opencodeGoCredentials',
  'zcodePlanCredentials',
  'deepseekCredentials'
] as const
const EARLY_CALL_WAIT_MS = 8_000
const RETRY_FAST_MS = 2_000
const RETRY_SLOW_MS = 30_000
const FAST_RETRIES = 30

function isPlainObject(value: unknown): value is ApiObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Upgrades window.api in place to the real preload table (src/preload/desktop-api.ts), forwarded
 *  to knotportd for the channels it serves, once the local runtime answers. */
export function installTauriDesktopForwarding(target: ApiObject): void {
  startDesktopNativeRequests()
  const web: ApiObject = { ...target }
  let live: ApiObject | null = null
  let settle: () => void = () => undefined
  const settled = new Promise<void>((resolve) => {
    settle = resolve
  })
  const upgrades = new Set<() => void>()
  setTimeout(settle, EARLY_CALL_WAIT_MS)

  const implementation = (path: string[]): unknown => {
    let cursor: unknown = live ?? web
    for (const key of path) {
      cursor =
        isPlainObject(cursor) || typeof cursor === 'function'
          ? (cursor as ApiObject)[key]
          : undefined
    }
    return cursor
  }
  const defer = (path: string[]): AnyFunction => {
    const name = path.at(-1) ?? ''
    return (...args: unknown[]) => {
      if (live) {
        return (implementation(path) as AnyFunction | undefined)?.(...args)
      }
      if (!name.startsWith('on')) {
        return settled.then(() => (implementation(path) as AnyFunction | undefined)?.(...args))
      }
      // A subscription made now listens on the web path at once and moves to knotportd's when it lands.
      let unsubscribe = (implementation(path) as AnyFunction | undefined)?.(...args)
      let active = true
      const upgrade = (): void => {
        upgrades.delete(upgrade)
        if (!active) {
          return
        }
        if (typeof unsubscribe === 'function') {
          ;(unsubscribe as () => void)()
        }
        unsubscribe = (implementation(path) as AnyFunction | undefined)?.(...args)
      }
      upgrades.add(upgrade)
      return () => {
        active = false
        upgrades.delete(upgrade)
        if (typeof unsubscribe === 'function') {
          ;(unsubscribe as () => void)()
        }
      }
    }
  }
  const wrap = (value: unknown, path: string[]): unknown => {
    if (typeof value === 'function') {
      return defer(path)
    }
    if (!isPlainObject(value)) {
      return value
    }
    return Object.fromEntries(
      Object.entries(value).map(([key, member]) => [key, wrap(member, [...path, key])])
    )
  }
  for (const namespace of DESKTOP_HOST_NAMESPACES) {
    if (namespace in target) {
      target[namespace] = wrap(target[namespace], [namespace])
    }
  }

  let attempts = 0
  const attempt = (): void => {
    attempts += 1
    void Promise.all([import('../../../../../preload/desktop-api'), loadServedDesktopChannels()])
      .then(([{ desktopApi }, served]) => {
        if (!served) {
          setTimeout(attempt, attempts < FAST_RETRIES ? RETRY_FAST_MS : RETRY_SLOW_MS)
          return
        }
        const forwarded = forwardDesktopApi(web, desktopApi, served) as ApiObject
        live = forwarded
        for (const [namespace, value] of Object.entries(forwarded)) {
          // Early callers keep their wrappers, which now route here; members only Electron has join.
          target[namespace] = (DESKTOP_HOST_NAMESPACES as readonly string[]).includes(namespace)
            ? wrap(value, [namespace])
            : value
        }
        settle()
        for (const upgrade of upgrades) {
          upgrade()
        }
      })
      .catch((error: unknown) => {
        console.error('[desktop-host] desktop contract forwarding unavailable:', error)
        settle()
      })
  }
  attempt()
}
