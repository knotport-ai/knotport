import { create } from 'zustand'

/** How far each file on its way to this computer has come, by revision, as main reports the bytes. */
const useTransfers = create<Record<string, number>>(() => ({}))
let listening = false

function listen(): void {
  const files = window.api?.collaboration?.files
  if (listening || !files?.onProgress) {
    return
  }
  listening = true
  files.onProgress(({ transferId, direction, transferredBytes, totalBytes }) => {
    if (direction === 'download' && totalBytes) {
      const percent = Math.min(100, Math.floor((transferredBytes / totalBytes) * 100))
      useTransfers.setState({ [transferId]: percent })
    }
  })
}

/** Call as a download starts: listens for its progress and forgets an earlier download of the same file. */
export function beginChatFileDownload(revisionId: string): void {
  listen()
  useTransfers.setState({ [revisionId]: 0 })
}

/** Null until some, but not all, of the file has come: before that there is nothing to measure. */
export function useChatFileDownloadPercent(revisionId: string): number | null {
  const percent = useTransfers((transfers) => transfers[revisionId] ?? 0)
  return percent > 0 && percent < 100 ? percent : null
}
