import type { RpcCallerScope } from './rpc-caller-scope'

/** The Tauri shell this runtime backs pairs over loopback with the desktop-control grant: this computer's own window. */
export function isTauriLocalDesktopWindow(scope: RpcCallerScope | undefined): boolean {
  return (
    process.env.KNOTPORT_TAURI_LOCAL_DESKTOP === '1' &&
    scope?.kind === 'runtime-paired' &&
    scope.grants.includes('desktop-control')
  )
}
