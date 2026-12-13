import {
  KNOTPORT_ACCOUNT_APPROVE_IN_BROWSER_RUNTIME_CAPABILITY,
  KNOTPORT_ACCOUNT_SERVER_SIGN_IN_RUNTIME_CAPABILITY
} from '../../shared/knotport-account-runtime-capabilities'
import type { KnotportServerSignIn } from './knotport-server-sign-in'

export type KnotportServerSignInSource =
  | KnotportServerSignIn
  | (() => Promise<KnotportServerSignIn>)

let installedSource: KnotportServerSignInSource | null = null
let resolvedInstance: KnotportServerSignIn | null = null
let loadingPromise: Promise<KnotportServerSignIn | null> | null = null
let generation = 0

/** One account per host process; the runtime advertises the capability only once installed. */
export function installKnotportServerSignIn(server: KnotportServerSignInSource | null): void {
  generation += 1
  resolvedInstance?.dispose()
  resolvedInstance = typeof server === 'function' ? null : server
  installedSource = server
  loadingPromise = null
}

export function getKnotportServerSignIn(): KnotportServerSignIn | null {
  return resolvedInstance
}

export function resolveKnotportServerSignIn(): Promise<KnotportServerSignIn | null> {
  if (resolvedInstance) {
    return Promise.resolve(resolvedInstance)
  }
  const source = installedSource
  if (!source) {
    return Promise.resolve(null)
  }
  if (typeof source !== 'function') {
    resolvedInstance = source
    return Promise.resolve(source)
  }
  if (!loadingPromise) {
    const loadGeneration = generation
    const loading = source()
      .then((instance) => {
        if (generation !== loadGeneration) {
          instance.dispose()
          return resolvedInstance
        }
        resolvedInstance = instance
        return instance
      })
      .catch((error) => {
        if (loadingPromise === loading) {
          loadingPromise = null
        }
        throw error
      })
    loadingPromise = loading
  }
  return loadingPromise
}

export function hasKnotportServerSignInInstalled(): boolean {
  return installedSource !== null
}

/** Only a host that installed its account sign-in can be signed in by a client. */
export function knotportAccountRuntimeCapabilities(): string[] {
  return installedSource
    ? [
        KNOTPORT_ACCOUNT_SERVER_SIGN_IN_RUNTIME_CAPABILITY,
        KNOTPORT_ACCOUNT_APPROVE_IN_BROWSER_RUNTIME_CAPABILITY
      ]
    : []
}
