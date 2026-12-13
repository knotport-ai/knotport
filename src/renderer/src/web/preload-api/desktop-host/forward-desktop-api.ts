// One window.api for every desktop host: each method of the real preload table (desktop-api.ts)
// reaches knotportd when it serves the channel, and otherwise keeps the Tauri/web implementation.
import { getFallbackResult } from '../web-fallback-api'
import { isDesktopChannelNotServed } from './electron-renderer-shim'

type AnyFunction = (...args: unknown[]) => unknown
type ApiObject = Record<string, unknown>

// Namespaces another line owns or the shell implements natively; never forwarded from here.
export const DESKTOP_FORWARDING_KEPT_NAMESPACES: ReadonlySet<string> = new Set([
  'settings',
  'ui',
  'onboarding',
  'keybindings',
  'shell',
  'notifications',
  'updater',
  'platform',
  'pty',
  'browser',
  'runtime',
  'runtimeEnvironments'
])

// window.api members whose channels carry another prefix.
const CHANNEL_PREFIX_BY_MEMBER: Readonly<Record<string, string>> = {
  voiceTranscribeAudio: 'voice',
  voiceGetCapabilities: 'voice'
}

function isPlainObject(value: unknown): value is ApiObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function webOrDefault(web: unknown, path: string[], args: unknown[]): unknown {
  return typeof web === 'function' ? (web as AnyFunction)(...args) : getFallbackResult(path, args)
}

function forwardMethod(desktop: AnyFunction, web: unknown, path: string[]): AnyFunction {
  return (...args: unknown[]) => {
    let result: unknown
    try {
      result = desktop(...args)
    } catch {
      // Not served, or a desktop-only API (process, webFrame) with no counterpart in this shell.
      return webOrDefault(web, path, args)
    }
    if (typeof result === 'function') {
      // A subscription: listen on both, since knotportd pushes only what its handlers broadcast.
      const webUnsubscribe = typeof web === 'function' ? (web as AnyFunction)(...args) : null
      return () => {
        ;(result as () => void)()
        if (typeof webUnsubscribe === 'function') {
          ;(webUnsubscribe as () => void)()
        }
      }
    }
    if (result instanceof Promise) {
      return result.catch((error: unknown) => {
        if (isDesktopChannelNotServed(error)) {
          return webOrDefault(web, path, args)
        }
        throw error
      })
    }
    return result
  }
}

function forwardObject(desktop: ApiObject, web: unknown, path: string[]): ApiObject {
  const webObject = isPlainObject(web) ? web : {}
  const merged: ApiObject = { ...webObject }
  for (const key of Object.keys(desktop)) {
    const descriptor = Object.getOwnPropertyDescriptor(desktop, key)
    if (!descriptor || 'get' in descriptor) {
      continue
    }
    const value = descriptor.value
    if (typeof value === 'function') {
      merged[key] = forwardMethod(value as AnyFunction, webObject[key], [...path, key])
    } else if (isPlainObject(value)) {
      merged[key] = forwardObject(value, webObject[key], [...path, key])
    } else if (!(key in merged)) {
      merged[key] = value
    }
  }
  return merged
}

/** Wraps only namespaces with a served `namespace:` channel, so others never pay a fallback. */
export function forwardDesktopApi<T extends object>(
  web: T,
  desktop: ApiObject,
  served: ReadonlySet<string>
): T {
  const servedNamespaces = new Set([...served].map((channel) => channel.split(':')[0]))
  const merged: ApiObject = { ...(web as ApiObject) }
  for (const [namespace, value] of Object.entries(desktop)) {
    const prefix = CHANNEL_PREFIX_BY_MEMBER[namespace] ?? namespace
    if (DESKTOP_FORWARDING_KEPT_NAMESPACES.has(namespace) || !servedNamespaces.has(prefix)) {
      continue
    }
    const current = (web as ApiObject)[namespace]
    if (typeof value === 'function') {
      merged[namespace] = forwardMethod(value as AnyFunction, current, [namespace])
    } else if (isPlainObject(value)) {
      merged[namespace] = forwardObject(value, current, [namespace])
    }
  }
  return merged as T
}
