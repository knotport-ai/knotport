import { runProcess } from '@knotport/process-host'
import { writeClipboardBuffer } from './clipboard-formats'
import {
  writeFileToClipboard,
  type ClipboardFileDeps,
  type ClipboardFileResult
} from './clipboard-file-copy'
import { ClipboardPublisherBusyError, publishClipboardOperation } from './clipboard-text-publisher'

/** Puts one resolved local file on the OS clipboard, in order with every other clipboard write. */
export function publishFileToClipboard(
  filePath: string,
  resolveFilePath: ClipboardFileDeps['resolveFilePath']
): Promise<ClipboardFileResult> {
  return publishClipboardOperation(filePath.length * 2, () =>
    writeFileToClipboard(filePath, {
      platform: process.platform,
      desktop: process.env.XDG_CURRENT_DESKTOP,
      resolveFilePath,
      writeBuffer: writeClipboardBuffer,
      runProcess
    })
  ).catch((error: unknown) => {
    if (error instanceof ClipboardPublisherBusyError) {
      return { ok: false, reason: 'clipboard-busy' }
    }
    throw error
  })
}
