import { BrowserWindow, dialog, type WebContents } from 'electron'
import { writeFile } from 'node:fs/promises'
import {
  cleanupLocalTransferPath,
  createSiblingTransferPath,
  inspectDownloadDestination,
  promoteDownloadedFile,
  type DownloadFileResult
} from './filesystem-download-promotion'
import { sanitizeLocalDownloadFilename } from './local-download-filename'

export async function saveLocalDownload(
  sender: WebContents,
  name: string,
  readBytes: () => Uint8Array | null,
  isCurrent?: () => boolean
): Promise<DownloadFileResult> {
  return await stageLocalDownload(
    sender,
    name,
    async (path) => {
      const bytes = readBytes()
      if (!bytes) {
        return false
      }
      await writeFile(path, bytes, { flag: 'wx', mode: 0o600 })
      return true
    },
    isCurrent
  )
}

export async function stageLocalDownload(
  sender: WebContents,
  name: string,
  stage: (path: string) => Promise<boolean>,
  isCurrent: () => boolean = () => true
): Promise<DownloadFileResult> {
  const permitted = () => !sender.isDestroyed() && isCurrent()
  if (!permitted()) {
    return { canceled: true }
  }
  const parent = BrowserWindow.fromWebContents(sender)
  const options = { defaultPath: sanitizeLocalDownloadFilename(name) }
  const result = parent
    ? await dialog.showSaveDialog(parent, options)
    : await dialog.showSaveDialog(options)
  if (result.canceled || !result.filePath || !permitted()) {
    return { canceled: true }
  }

  const destinationPath = result.filePath
  const { existed } = await inspectDownloadDestination(destinationPath)
  const stagedPath = createSiblingTransferPath(destinationPath, 'download')
  let promoted = false
  try {
    if (!(await stage(stagedPath)) || !permitted()) {
      return { canceled: true }
    }
    await promoteDownloadedFile(stagedPath, destinationPath, existed)
    promoted = true
    return { canceled: false, destinationPath }
  } finally {
    if (!promoted) {
      await cleanupLocalTransferPath(stagedPath)
    }
  }
}
