import { isTauriLocalRuntimeDisabled } from '../../pairing/tauri-local-runtime'
import { webRuntimeState } from '../../runtime/client/web-runtime-session'
import { isTauriShellRuntime } from '../tauri-transport'

type TauriInvoke = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>

/** True only when this page is the Tauri shell talking to its own loopback knotportd, never a remote browser. */
export function isTauriLocalDesktop(): boolean {
  if (!isTauriShellRuntime() || isTauriLocalRuntimeDisabled()) {
    return false
  }
  // The local runtime's per-launch credentials are session-only; a stored remote pairing is not.
  return webRuntimeState.activeEnvironment?.sessionOnly === true
}

function readTauriInvoke(): TauriInvoke | null {
  const core = (window as unknown as { __TAURI__?: { core?: { invoke?: unknown } } }).__TAURI__
    ?.core
  return typeof core?.invoke === 'function' ? (core.invoke as TauriInvoke) : null
}

export type TauriNativeResult<T> = { ok: true; value: T } | { ok: false; error: string }

/** Calls a shell command; an older shell without it answers `{ ok: false }` instead of throwing. */
export async function invokeTauriNative<T>(
  cmd: string,
  args?: Record<string, unknown>
): Promise<TauriNativeResult<T>> {
  const invoke = readTauriInvoke()
  if (!invoke) {
    return { ok: false, error: 'tauri_unavailable' }
  }
  try {
    return { ok: true, value: await invoke<T>(cmd, args) }
  } catch (error) {
    return { ok: false, error: typeof error === 'string' ? error : String(error) }
  }
}

/** Picks the local implementation in the Tauri desktop shell and keeps the remote one elsewhere. */
export function whenLocalDesktop<F extends (...args: never[]) => unknown>(local: F, remote: F): F {
  return ((...args: Parameters<F>) => (isTauriLocalDesktop() ? local : remote)(...args)) as F
}

/** Decided once at install: the Tauri shell with its own knotportd implements the desktop contract. */
export function isTauriDesktopHostShell(): boolean {
  return isTauriShellRuntime() && !isTauriLocalRuntimeDisabled()
}
