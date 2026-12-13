import { BrowserWindow } from 'electron'
import { readFile, stat } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import { MAX_REPO_ICON_UPLOAD_BYTES } from '../../../shared/repository/appearance/repo-icon'
import {
  repoIconPickFailure,
  type RepoIconPickResult
} from '../../../shared/repository/appearance/repo-icon-pick-failure-copy'
import { translateMain } from '../../i18n/main-i18n'
import { showSingleFlightOpenDialog } from '../dialogs/single-flight-open-dialog'
import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'

const REPO_ICON_IMAGE_MIME_TYPES: Record<string, string> = {
  '.png': 'image/png'
}

export function registerShellFilePickerHandlers(ipc: IpcHandleRegistrar): void {
  ipc.handle(
    'shell:pickDirectory',
    async (event, args: { defaultPath?: string }): Promise<string | null> => {
      const result = await showSingleFlightOpenDialog(
        {
          defaultPath: args.defaultPath,
          // macOS creation-enabled pickers can create typed prefixes; this picker grants existing folders only.
          properties: ['openDirectory']
        },
        BrowserWindow.fromWebContents(event.sender)
      )
      return result.canceled ? null : (result.filePaths[0] ?? null)
    }
  )

  ipc.handle(
    'shell:pickFileOrDirectory',
    async (event, args?: { defaultPath?: string }): Promise<string | null> => {
      const properties: Electron.OpenDialogOptions['properties'] =
        process.platform === 'darwin' ? ['openFile', 'openDirectory'] : ['openFile']
      const result = await showSingleFlightOpenDialog(
        {
          defaultPath: args?.defaultPath,
          properties
        },
        BrowserWindow.fromWebContents(event.sender)
      )
      return result.canceled ? null : (result.filePaths[0] ?? null)
    }
  )

  // Native dialogs avoid Electron prompt/file-input reliability issues.
  ipc.handle('shell:pickAttachment', async (event): Promise<string | null> => {
    const result = await showSingleFlightOpenDialog(
      { properties: ['openFile'] },
      BrowserWindow.fromWebContents(event.sender)
    )
    return result.canceled ? null : (result.filePaths[0] ?? null)
  })

  // Keep single-file callers, including interpreter selection, on pickAttachment.
  ipc.handle('shell:pickAttachments', async (event): Promise<string[]> => {
    const result = await showSingleFlightOpenDialog(
      {
        properties: ['openFile', 'multiSelections']
      },
      BrowserWindow.fromWebContents(event.sender)
    )
    return result.canceled ? [] : result.filePaths
  })

  ipc.handle('shell:pickImage', async (event): Promise<string | null> => {
    const result = await showSingleFlightOpenDialog(
      {
        properties: ['openFile'],
        filters: [
          {
            name: translateMain('native.dialog.images', 'Images'),
            extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico']
          }
        ]
      },
      BrowserWindow.fromWebContents(event.sender)
    )
    if (result.canceled || result.filePaths.length === 0) {
      return null
    }
    return result.filePaths[0]
  })

  ipc.handle('shell:pickRepoIconImage', async (event): Promise<RepoIconPickResult> => {
    const result = await showSingleFlightOpenDialog(
      {
        properties: ['openFile'],
        filters: [
          {
            name: translateMain('native.dialog.repoIconImages', 'Repo icon images'),
            extensions: ['png']
          }
        ]
      },
      BrowserWindow.fromWebContents(event.sender)
    )
    if (result.canceled || result.filePaths.length === 0) {
      return null
    }

    const filePath = result.filePaths[0]
    const extension = extname(filePath).toLowerCase()
    const mimeType = REPO_ICON_IMAGE_MIME_TYPES[extension]
    if (!mimeType) {
      return repoIconPickFailure('notPng')
    }

    const stats = await stat(filePath)
    if (stats.size > MAX_REPO_ICON_UPLOAD_BYTES) {
      return repoIconPickFailure('tooLarge')
    }

    const buffer = await readFile(filePath)
    return {
      dataUrl: `data:${mimeType};base64,${buffer.toString('base64')}`,
      fileName: basename(filePath)
    }
  })

  ipc.handle('shell:pickAudio', async (event): Promise<string | null> => {
    const result = await showSingleFlightOpenDialog(
      {
        properties: ['openFile'],
        filters: [
          {
            name: translateMain('native.dialog.audio', 'Audio'),
            extensions: ['ogg', 'mp3', 'wav', 'm4a', 'aac', 'flac']
          }
        ]
      },
      BrowserWindow.fromWebContents(event.sender)
    )
    if (result.canceled || result.filePaths.length === 0) {
      return null
    }
    return result.filePaths[0]
  })
}
