// Cross-platform native file/folder picker hook for PublishResourceDialog.
import { useState } from 'react'
import { runWithFinally } from '@/lib/run-with-finally'

export function usePublishLocalPathPicker(options: {
  pickLocalPath?: () => Promise<string | null>
  pickLocalDirectory?: () => Promise<string | null>
  onPicked: (pickedPath: string) => void
}) {
  const { pickLocalPath, pickLocalDirectory, onPicked } = options
  const [picking, setPicking] = useState(false)

  const canBrowseFileOrDir = Boolean(
    pickLocalPath || window.api?.shell?.pickFileOrDirectory || window.api?.shell?.pickAttachment
  )
  const isMacPlatform =
    typeof navigator !== 'undefined' && /mac/i.test(navigator.platform || navigator.userAgent)
  const canBrowseSeparateFolder = Boolean(
    pickLocalDirectory || (!isMacPlatform && window.api?.shell?.pickDirectory)
  )

  const runPicker = async (
    picker: (() => Promise<string | null>) | null,
    logScope: string
  ): Promise<void> => {
    if (picking || !picker) {
      return
    }
    setPicking(true)
    await runWithFinally(
      async () => {
        try {
          const picked = await picker()
          if (picked && picked.trim()) {
            onPicked(picked.trim())
          }
        } catch (err) {
          console.warn(`[knotport-network:${logScope}]`, err)
        }
      },
      () => setPicking(false)
    )
  }

  const browseLocalPath = (): void => {
    const picker =
      pickLocalPath ??
      (window.api?.shell?.pickFileOrDirectory
        ? () => window.api.shell.pickFileOrDirectory!({})
        : window.api?.shell?.pickAttachment
          ? () => window.api.shell.pickAttachment()
          : null)
    void runPicker(picker, 'browse-local')
  }

  const browseLocalFolder = (): void => {
    const picker =
      pickLocalDirectory ??
      (window.api?.shell?.pickDirectory ? () => window.api.shell.pickDirectory({}) : null)
    void runPicker(picker, 'browse-folder')
  }

  return {
    picking,
    canBrowseFileOrDir,
    canBrowseSeparateFolder,
    browseLocalPath,
    browseLocalFolder
  }
}
