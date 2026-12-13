import { ipcMain } from 'electron'
import type { IpcHandleRegistrar } from '../../lazy-ipc-handle-group'
import type { KnotportdManagedRuntimeStatus } from '../../../../shared/remote-runtime/knotportd-lifecycle/knotportd-managed-runtime'
import { createManagedKnotportdEnvironment } from '../../../managed-server/lifecycle/knotportd-runtime-deployment'
import { getManagedKnotportdRuntimeStatus } from '../../../managed-server/lifecycle/knotportd-runtime-status'

export function registerKnotportdRuntimeLifecycleHandlers(
  options: {
    getUserDataPath: () => string
  },
  ipc: IpcHandleRegistrar = ipcMain
): void {
  ipc.handle(
    'runtimeEnvironments:deployKnotportd',
    async (_event, args: { name: string; sshTargetId: string; force?: boolean }) =>
      createManagedKnotportdEnvironment(options.getUserDataPath(), {
        name: requiredString(args?.name, 'Server name'),
        sshTargetId: requiredString(args?.sshTargetId, 'SSH target'),
        force: args?.force === true
      })
  )
  ipc.handle(
    'runtimeEnvironments:getKnotportdStatus',
    (_event, args: { selector: string }): Promise<KnotportdManagedRuntimeStatus> =>
      getManagedKnotportdRuntimeStatus(
        options.getUserDataPath(),
        requiredString(args?.selector, 'Server')
      )
  )
}

export function requiredString(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`${label} is required.`)
  }
  return value.trim()
}
