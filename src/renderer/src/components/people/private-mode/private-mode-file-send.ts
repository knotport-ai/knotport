// File attachment transfer runner for 1:1 Private Mode (enforces 100 MiB stateless relay cap).
import { PrivateModeRpcError, type PrivateModeClient } from './private-mode-rpc'
import {
  MAX_RELAY_FILE_BYTES,
  type PrivateFileAttachmentItem,
  type PrivatePeerStatus
} from './private-mode-types'

async function readFileAsBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  let binary = ''
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!)
  }
  return btoa(binary)
}

export async function dispatchPrivateModeFileUpload(args: {
  file: File
  peerEndpointId: string
  status: PrivatePeerStatus
  client: PrivateModeClient
  setFiles: React.Dispatch<React.SetStateAction<PrivateFileAttachmentItem[]>>
  onStatusChange?: (next: PrivatePeerStatus) => void
  previewDataUrl?: string
}): Promise<void> {
  const { file, peerEndpointId, status, client, setFiles, onStatusChange, previewDataUrl } = args
  const transferId = `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  const nowIso = new Date().toISOString()
  const isDirect =
    status.activeTransport === 'direct_lan' || status.activeTransport === 'direct_wan'

  if (file.size > MAX_RELAY_FILE_BYTES && !isDirect) {
    setFiles((prev) => [
      ...prev,
      {
        transferId,
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        totalBytes: file.size,
        fileSha256: null,
        status: 'error',
        transport: status.activeTransport,
        progressPercent: 0,
        errorCode: 'FILE_REQUIRES_DIRECT_TRANSPORT',
        createdAt: nowIso
      }
    ])
    return
  }

  setFiles((prev) => [
    ...prev,
    {
      transferId,
      fileName: file.name,
      mimeType: file.type || 'application/octet-stream',
      totalBytes: file.size,
      fileSha256: null,
      status: 'sending',
      transport: status.activeTransport,
      progressPercent: 35,
      ...(previewDataUrl ? { previewDataUrl } : {}),
      createdAt: nowIso
    }
  ])

  try {
    const dataBase64 = await readFileAsBase64(file)
    const result = await client.sendPrivateFile({
      peerEndpointId,
      fileName: file.name,
      mimeType: file.type || 'application/octet-stream',
      dataBase64,
      declaredTotalBytes: file.size
    })
    setFiles((prev) =>
      prev.map((item) =>
        item.transferId === transferId
          ? {
              ...item,
              transferId: result.transferId,
              fileSha256: result.fileSha256,
              status: result.delivered ? 'sent' : 'queued_offline',
              transport: result.activeTransport,
              progressPercent: 100
            }
          : item
      )
    )
  } catch (err: unknown) {
    const code =
      err instanceof PrivateModeRpcError && err.code === 'FILE_REQUIRES_DIRECT_TRANSPORT'
        ? 'FILE_REQUIRES_DIRECT_TRANSPORT'
        : err instanceof PrivateModeRpcError && err.code === 'KEY_CHANGED'
          ? 'KEY_CHANGED'
          : 'SEND_FAILED'
    if (code === 'KEY_CHANGED') {
      onStatusChange?.({ ...status, trustState: 'KEY_CHANGED' })
    }
    setFiles((prev) =>
      prev.map((item) =>
        item.transferId === transferId
          ? {
              ...item,
              status: 'error',
              progressPercent: 0,
              errorCode: code,
              errorMessage: err instanceof Error ? err.message : String(err)
            }
          : item
      )
    )
  }
}
