// The app a goal journey runs in, for what asks where its files are.
import { join } from 'node:path'
import { setAppEnvironment } from '../../../shared/app-lifecycle/app-environment'

/** The app itself, with everything it keeps in this folder. */
export function journeyAppIn(root: string): void {
  setAppEnvironment({
    // The bots' home folders and memory follow it, so none is the owner's own.
    getPath: (name) => (name === 'userData' ? root : join(root, name)),
    getAppPath: () => root,
    getVersion: () => '0.0.0',
    isPackaged: () => false,
    onWillQuit: () => {},
    exit: () => {},
    getAppMetrics: () => []
  })
}
