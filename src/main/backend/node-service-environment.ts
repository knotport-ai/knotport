import type { AppEnvironment, AppProcessMetric } from '../../shared/app-lifecycle/app-environment'
import type { BackendBootstrap } from '../../shared/backend/backend-service-contract'

export function createDesktopBackendEnvironment(config: BackendBootstrap) {
  return createNodeServiceEnvironment({
    getPath(name) {
      if (name !== 'userData') {
        throw new Error(`Desktop backend path is unsupported: ${name}`)
      }
      return config.paths.userData
    },
    getAppPath: () => config.appPath,
    getVersion: () => config.build,
    isPackaged: () => config.isPackaged
  })
}

export function createNodeServiceEnvironment(
  host: Pick<
    AppEnvironment,
    'getPath' | 'getAppPath' | 'getVersion' | 'isPackaged' | 'getCliLauncherPath'
  >
): {
  environment: AppEnvironment
  runQuitHandlers(): void
} {
  const quitHandlers: (() => void)[] = []
  return {
    environment: {
      ...host,
      onWillQuit: (handler) => quitHandlers.push(handler),
      exit: (code = 0) => process.exit(code),
      getAppMetrics: tauriShellAppMetrics
    },
    runQuitHandlers() {
      const errors: unknown[] = []
      for (const handler of quitHandlers.splice(0)) {
        try {
          handler()
        } catch (error) {
          errors.push(error)
        }
      }
      if (errors.length) {
        throw new AggregateError(errors, 'backend_service_quit_handlers_failed')
      }
    }
  }
}

// A Tauri desktop's own processes are its shell (this runtime's parent) and this runtime.
function tauriShellAppMetrics(): AppProcessMetric[] {
  if (process.env.KNOTPORT_TAURI_LOCAL_DESKTOP !== '1') {
    return []
  }
  return [
    { pid: process.ppid, type: 'Browser' },
    { pid: process.pid, type: 'Utility' }
  ]
}
