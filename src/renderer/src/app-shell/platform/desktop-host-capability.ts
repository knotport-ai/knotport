/** Global the Tauri shell sets before the renderer loads when it runs its own knotportd. */
export const DESKTOP_HOST_CAPABILITY_GLOBAL = '__KNOTPORT_DESKTOP_HOST__'

type DesktopHostGlobals = {
  __KNOTPORT_DESKTOP_HOST__?: unknown
  __KNOTPORT_TAURI__?: { localRuntime?: { enabled?: unknown } | null } | null
}

/** The one desktop-host capability; a remote browser client never declares it. Undefined when the host did not say. */
export function readDesktopHostCapability(): boolean | undefined {
  if (typeof window === 'undefined') {
    return undefined
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: shell fields are optional and both capability values are checked at runtime.
  const host = window as Window & DesktopHostGlobals
  const declared = host[DESKTOP_HOST_CAPABILITY_GLOBAL]
  if (typeof declared === 'boolean') {
    return declared
  }
  // Tauri shells built before the flag still declare whether they run their own runtime.
  const enabled = host.__KNOTPORT_TAURI__?.localRuntime?.enabled
  return typeof enabled === 'boolean' ? enabled : undefined
}
