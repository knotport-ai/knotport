import { ipcMain } from 'electron'
import type { IpcHandleRegistrar } from '../../lazy-ipc-handle-group'
import type {
  KnotportdManagedConversionResult,
  KnotportdManagedPendingMigrationRow
} from '../../../../shared/remote-runtime/knotportd-lifecycle/knotportd-managed-runtime'
import { listPendingManagedKnotportdMigrations } from '../../../managed-server/lifecycle/knotportd-managed-migration-status'
import { convertSshTargetToManagedKnotportd } from '../../../managed-server/lifecycle/knotportd-runtime-conversion'
import { conversionCollaborators } from '../../../managed-server/lifecycle/knotportd-runtime-conversion-wiring'
import { requiredString } from './knotportd-runtime-lifecycle-handlers'

export function registerKnotportdRuntimeConversionHandlers(
  getUserDataPath: () => string,
  ipc: IpcHandleRegistrar = ipcMain
): void {
  ipc.handle(
    'runtimeEnvironments:convertSshHostToManagedKnotportd',
    (
      _event,
      args: { sshTargetId: string; name: string }
    ): Promise<KnotportdManagedConversionResult> => {
      return convertSshTargetToManagedKnotportd(getUserDataPath(), {
        sshTargetId: requiredString(args?.sshTargetId, 'SSH target'),
        name: requiredString(args?.name, 'Server name'),
        ...conversionCollaborators()
      })
    }
  )
  ipc.handle(
    'runtimeEnvironments:listPendingKnotportdMigrations',
    (): KnotportdManagedPendingMigrationRow[] =>
      listPendingManagedKnotportdMigrations(getUserDataPath())
  )
}
