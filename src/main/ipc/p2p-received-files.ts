import { z } from 'zod'
import {
  P2P_LIST_RECEIVED_FILES_CHANNEL,
  P2P_SAVE_RECEIVED_FILE_CHANNEL
} from '../../shared/p2p/p2p-events'
import { parseP2pEndpointId } from '../../shared/p2p/p2p-endpoint'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { getP2pPrivateService } from '../p2p/p2p-runtime'
import { saveLocalDownload } from './filesystem/downloads/save-local-download'
import type { IpcHandleRegistrar } from './lazy-ipc-handle-group'
import { isTrustedUIRendererMainFrame } from './ui'

const transferIdSchema = lazyZodSchema(() => z.string().min(1).max(128))

export function registerP2pReceivedFileHandlers(ipc: IpcHandleRegistrar): void {
  ipc.handle(P2P_LIST_RECEIVED_FILES_CHANNEL, (event, peer: unknown) => {
    if (!isTrustedUIRendererMainFrame(event)) {
      return []
    }
    const peerId = parseP2pEndpointId(z.string().parse(peer)).canonical
    return getP2pPrivateService().listReceivedFiles(peerId)
  })

  ipc.handle(P2P_SAVE_RECEIVED_FILE_CHANNEL, async (event, peer: unknown, transfer: unknown) => {
    if (!isTrustedUIRendererMainFrame(event)) {
      return { canceled: true }
    }
    const peerId = parseP2pEndpointId(z.string().parse(peer)).canonical
    const transferId = transferIdSchema.parse(transfer)
    const service = getP2pPrivateService()
    const file = service.getReceivedFile(peerId, transferId)
    if (!file) {
      throw new Error('Private file is unavailable')
    }
    return await saveLocalDownload(
      event.sender,
      file.fileName,
      () => service.getReceivedFile(peerId, transferId)?.data ?? null,
      () => service.getReceivedFile(peerId, transferId) === file
    )
  })
}
