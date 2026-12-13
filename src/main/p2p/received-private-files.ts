import type { P2pEndpointId } from '../../shared/p2p/p2p-endpoint'
import type { P2pReceivedFile } from '../../shared/p2p/p2p-events'
import type { CompletedPrivateFile } from './p2p-file-transfer'

const RETAINED_BYTES = 256 * 1024 * 1024
const RETAINED_FILES = 64

export class ReceivedPrivateFiles {
  private readonly files = new Map<
    string,
    { metadata: P2pReceivedFile; file: CompletedPrivateFile }
  >()
  private bytes = 0

  clear(): void {
    this.files.clear()
    this.bytes = 0
  }

  list(peer: P2pEndpointId): P2pReceivedFile[] {
    return [...this.files.values()]
      .map(({ metadata }) => metadata)
      .filter((metadata) => metadata.peerEndpointId === peer)
  }

  get(peer: P2pEndpointId, transferId: string): CompletedPrivateFile | null {
    return this.files.get(JSON.stringify([peer, transferId]))?.file ?? null
  }

  add(metadata: P2pReceivedFile, file: CompletedPrivateFile): boolean {
    const key = JSON.stringify([metadata.peerEndpointId, metadata.transferId])
    if (this.files.has(key)) {
      return false
    }
    for (const [oldKey, old] of this.files) {
      if (this.files.size < RETAINED_FILES && this.bytes + file.totalBytes <= RETAINED_BYTES) {
        break
      }
      this.files.delete(oldKey)
      this.bytes -= old.file.totalBytes
    }
    this.files.set(key, { metadata, file })
    this.bytes += file.totalBytes
    return true
  }
}
