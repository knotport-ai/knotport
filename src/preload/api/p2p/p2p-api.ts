import type { P2pPushEvent, P2pReceivedFile } from '../../../shared/p2p/p2p-events'

export type P2pApi = {
  onP2pEvent: (callback: (event: P2pPushEvent) => void) => () => void
  listReceivedFiles: (peerEndpointId: string) => Promise<P2pReceivedFile[]>
  saveReceivedFile: (
    peerEndpointId: string,
    transferId: string
  ) => Promise<{ canceled: true } | { canceled: false; destinationPath: string }>
}
