import { ipcRenderer } from 'electron'
import type {
  KnotportUninstallFinishAction,
  KnotportUninstallPlan,
  KnotportUninstallRunStepArgs
} from '../../../shared/uninstall/knotport-uninstall-types'
import type { PreloadApi } from '../../api-types'

export const knotportUninstallApi = {
  getPlan: (): Promise<KnotportUninstallPlan> => ipcRenderer.invoke('knotportUninstall:getPlan'),
  runStep: (args: KnotportUninstallRunStepArgs): Promise<KnotportUninstallPlan> =>
    ipcRenderer.invoke('knotportUninstall:runStep', args),
  finish: (action: KnotportUninstallFinishAction): Promise<void> =>
    ipcRenderer.invoke('knotportUninstall:finish', action)
} satisfies PreloadApi['knotportUninstall']
