import { isPlainMailto } from '../../../shared/shell/opening/plain-mailto'
import { ipcMain, shell } from 'electron'
import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'
import { posix, win32 } from 'node:path'
import type {
  ShellOpenExternalEditorRequest,
  ShellOpenExternalEditorResult,
  ShellOpenFileResult,
  ShellOpenLocalPathResult
} from '../../../shared/shell/opening/shell-open-types'
import type { RuntimeFileOpenPosition } from '../../../shared/file-access/runtime-editor-file-open'
import type { RuntimeStore } from '../../runtime/construction/runtime-store-contract'
import type { Store } from '../../persistence/loading-store/store'
import {
  launchExternalEditor,
  resolveExternalEditorLaunchSpec
} from '../../external-editors/external-editor-launch'
import { resolveRemoteSshEditorLaunchSpec } from '../../external-editors/remote-ssh-editor-launch'
import { resolveOpenInEditorCommand } from '../../external-editors/open-in-editor-command'
import { openPathInDefaultApp } from '../../external-editors/default-app-location-open'
import { registerForwardedUrlOpenHandler } from './forwarded-url-open-handler'
import { toSshExecutionHostId } from '../../../shared/execution-host/execution-host'
import {
  isEditorSshHostForOwner,
  listAppRuntimeEnvironments,
  type ListRuntimeEnvironments
} from './shell-editor-ssh-host'
import {
  isLocallyOwned,
  localFileUriPath,
  resolveOwnedPathTarget,
  validateLocalPathTarget
} from './shell-owned-path-target'
import { inspectLinkedFile } from './linked-file-inspection'
import { registerShellPathExistenceHandlers } from './shell-path-existence-handlers'
import { registerShellUncConfirmationHandler } from './shell-unc-confirmation-handler'
import { registerShellFilePickerHandlers } from './shell-file-pickers'

async function openInFileManager(
  store: ShellHandlerStore,
  pathValue: string,
  ownerHostId: unknown
): Promise<ShellOpenLocalPathResult> {
  const target = await resolveOwnedPathTarget(pathValue, ownerHostId, store)
  if (!target.ok) {
    return target
  }
  try {
    shell.showItemInFolder(target.path)
    return { ok: true }
  } catch {
    return { ok: false, reason: 'launch-failed' }
  }
}

type ShellHandlerStore = Pick<Store, 'getSshTarget' | 'getSettings'> &
  Omit<RuntimeStore, 'getSettings'>

async function openInExternalEditor(
  store: ShellHandlerStore,
  request: ShellOpenExternalEditorRequest,
  listRuntimeEnvironments: ListRuntimeEnvironments
): Promise<ShellOpenExternalEditorResult> {
  const command = resolveOpenInEditorCommand(request, store.getSettings().openInApplications)
  if (command === null) {
    return { ok: false, reason: 'launch-failed' }
  }
  const connectionId = request.connectionId?.trim()
  if (connectionId) {
    const sshTarget = store.getSshTarget(connectionId)
    if (!sshTarget) {
      return request.ownerHostId === toSshExecutionHostId(connectionId)
        ? { ok: false, reason: 'ssh-target-not-found' }
        : { ok: false, reason: 'remote-runtime-unsupported' }
    }
    if (!(await isEditorSshHostForOwner(sshTarget, request.ownerHostId, listRuntimeEnvironments))) {
      return { ok: false, reason: 'remote-runtime-unsupported' }
    }
    if (sshTarget.owner?.type === 'on-demand-runtime') {
      return { ok: false, reason: 'remote-runtime-unsupported' }
    }
    if (!posix.isAbsolute(request.path) && !win32.isAbsolute(request.path)) {
      return { ok: false, reason: 'not-absolute' }
    }
    const remoteLaunch = resolveRemoteSshEditorLaunchSpec(command, request.path, sshTarget)
    if (!remoteLaunch.ok) {
      return remoteLaunch
    }
    try {
      await launchExternalEditor(remoteLaunch.launchSpec)
      return { ok: true }
    } catch {
      return { ok: false, reason: 'launch-failed' }
    }
  }

  const target = await resolveOwnedPathTarget(request.path, request.ownerHostId, store)
  if (!target.ok) {
    return target
  }
  try {
    // VS Code and Cursor derive --remote wsl+<distro> from UNC paths.
    await launchExternalEditor(resolveExternalEditorLaunchSpec(command, target.path))
    return { ok: true }
  } catch {
    return { ok: false, reason: 'launch-failed' }
  }
}

/**
 * Open a linked file with the OS default app unless that would run it. Launchable binaries and
 * bundles are revealed; launchable text (scripts) is revealed too, or with `textInEditor` left to
 * the caller to show in Knotport. Main decides; the renderer only learns the outcome.
 */
async function openWithSystemDefault(
  store: ShellHandlerStore,
  pathValue: string,
  ownerHostId: unknown,
  textInEditor: boolean,
  location?: RuntimeFileOpenPosition
): Promise<ShellOpenFileResult> {
  if (!isLocallyOwned(ownerHostId)) {
    return 'failed'
  }
  const target = await validateLocalPathTarget(pathValue, undefined, store)
  if (!target.ok) {
    return 'failed'
  }
  try {
    const action = await inspectLinkedFile(target.path)
    if (action === 'view-as-text' && textInEditor) {
      return 'open-in-editor'
    }
    if (action !== 'open') {
      shell.showItemInFolder(target.path)
      return 'revealed'
    }
    const errorMessage = await openPathInDefaultApp(target.path, location)
    return errorMessage.length === 0 ? 'opened' : 'failed'
  } catch {
    return 'failed'
  }
}

export function registerShellHandlers(
  store: ShellHandlerStore,
  listRuntimeEnvironments: ListRuntimeEnvironments = listAppRuntimeEnvironments,
  ipc: IpcHandleRegistrar = ipcMain
): void {
  ipc.handle(
    'shell:openPath',
    async (_event, path: string, ownerHostId: unknown): Promise<void> => {
      // Preserve the legacy fire-and-forget contract while applying the common path validation.
      void (await openInFileManager(store, path, ownerHostId))
    }
  )

  ipc.handle(
    'shell:openInFileManager',
    (_event, path: string, ownerHostId: unknown): Promise<ShellOpenLocalPathResult> =>
      openInFileManager(store, path, ownerHostId)
  )

  ipc.handle(
    'shell:openInExternalEditor',
    (_event, request: ShellOpenExternalEditorRequest): Promise<ShellOpenExternalEditorResult> =>
      openInExternalEditor(store, request, listRuntimeEnvironments)
  )

  registerForwardedUrlOpenHandler(ipc)

  ipc.handle('shell:openUrl', (_event, rawUrl: string) => {
    let parsed: URL
    try {
      parsed = new URL(rawUrl)
    } catch {
      return
    }

    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:' && !isPlainMailto(rawUrl)) {
      return
    }

    return shell.openExternal(parsed.toString())
  })

  ipc.handle(
    'shell:openFilePath',
    async (
      _event,
      filePath: string,
      ownerHostId: unknown,
      location?: RuntimeFileOpenPosition
    ): Promise<boolean> =>
      (await openWithSystemDefault(store, filePath, ownerHostId, false, location)) !== 'failed'
  )

  ipc.handle(
    'shell:openFileUri',
    async (_event, rawUri: string, ownerHostId: unknown): Promise<ShellOpenFileResult> => {
      const filePath = localFileUriPath(rawUri)
      // Callers of this channel show `open-in-editor` results in a Knotport editor tab.
      return filePath === null
        ? 'failed'
        : openWithSystemDefault(store, filePath, ownerHostId, true)
    }
  )

  registerShellPathExistenceHandlers(ipc, store)
  registerShellUncConfirmationHandler(store, ipc)
  registerShellFilePickerHandlers(ipc)
}
