import { createHash, randomUUID } from 'node:crypto'
import type { P2pEndpointId } from '../../shared/p2p/p2p-endpoint'
import type { EndpointKeyBundle } from '../../shared/p2p/p2p-x3dh'
import {
  DEFAULT_FILE_CHUNK_BYTES,
  MAX_RELAY_FILE_BYTES,
  type P2pActiveTransport,
  type P2pFileChunkPayload,
  type P2pFileManifestPayload,
  type P2pInnerPayload
} from '../../shared/p2p/p2p-wire'
import { assertFileTransferTransportAllowed } from './p2p-transport-mux'

export type SendPrivateFileInput = {
  peerEndpointId: P2pEndpointId
  fileName: string
  mimeType: string
  data?: Uint8Array
  declaredTotalBytes?: number
  chunkSize?: number
}

export async function dispatchPrivateFileTransfer(params: {
  peerId: P2pEndpointId
  input: SendPrivateFileInput & { peerBundle?: EndpointKeyBundle }
  selectedTransport: P2pActiveTransport
  nowIso: string
  sendPayload: (
    payload: P2pInnerPayload,
    options: { peerBundle?: EndpointKeyBundle; allowRelay: boolean }
  ) => Promise<{ delivered: boolean; activeTransport: P2pActiveTransport }>
}): Promise<{
  transferId: string
  totalChunks: number
  fileSha256: string
  activeTransport: P2pActiveTransport
  delivered: boolean
}> {
  const totalBytes = params.input.declaredTotalBytes ?? params.input.data?.length ?? 0
  assertFileTransferTransportAllowed(totalBytes, params.selectedTransport)
  if (totalBytes !== (params.input.data?.length ?? 0)) {
    throw new Error('The file data does not match the selected file size')
  }

  const { manifest, chunks } = chunkFileBytes({
    fileName: params.input.fileName,
    mimeType: params.input.mimeType,
    data: params.input.data ?? new Uint8Array(0),
    chunkSize: params.input.chunkSize,
    nowIso: params.nowIso
  })

  const allowRelay = totalBytes <= MAX_RELAY_FILE_BYTES
  const manifestRes = await params.sendPayload(manifest, {
    peerBundle: params.input.peerBundle,
    allowRelay
  })
  let allDelivered = manifestRes.delivered
  let lastTransport = manifestRes.activeTransport

  for (const chunk of chunks) {
    const chunkRes = await params.sendPayload(chunk, {
      peerBundle: params.input.peerBundle,
      allowRelay
    })
    allDelivered = allDelivered && chunkRes.delivered
    lastTransport = chunkRes.activeTransport
  }

  return {
    transferId: manifest.transferId,
    totalChunks: manifest.totalChunks,
    fileSha256: manifest.fileSha256,
    activeTransport: lastTransport,
    delivered: allDelivered
  }
}

export type ChunkedFileResult = {
  manifest: P2pFileManifestPayload
  chunks: P2pFileChunkPayload[]
}

export type CompletedPrivateFile = {
  transferId: string
  fileName: string
  mimeType: string
  totalBytes: number
  fileSha256: string
  data: Uint8Array
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

export function chunkFileBytes(params: {
  transferId?: string
  fileName: string
  mimeType: string
  data: Uint8Array
  chunkSize?: number
  nowIso?: string
}): ChunkedFileResult {
  const transferId = params.transferId ?? randomUUID()
  const chunkSize = params.chunkSize ?? DEFAULT_FILE_CHUNK_BYTES
  if (chunkSize <= 0) {
    throw new Error('File chunk size must be positive')
  }
  const nowIso = params.nowIso ?? new Date().toISOString()
  const fileSha256 = sha256Hex(params.data)

  const chunks: P2pFileChunkPayload[] = []
  const chunkHashes: string[] = []
  const totalChunks = params.data.length === 0 ? 0 : Math.ceil(params.data.length / chunkSize)

  for (let i = 0; i < totalChunks; i += 1) {
    const start = i * chunkSize
    const end = Math.min(start + chunkSize, params.data.length)
    const slice = params.data.subarray(start, end)
    const chunkSha256 = sha256Hex(slice)
    chunkHashes.push(chunkSha256)
    chunks.push({
      type: 'p2p.file.chunk',
      transferId,
      chunkIndex: i,
      chunkSha256,
      dataBase64: Buffer.from(slice).toString('base64')
    })
  }

  const manifest: P2pFileManifestPayload = {
    type: 'p2p.file.manifest',
    transferId,
    fileName: params.fileName,
    mimeType: params.mimeType,
    totalBytes: params.data.length,
    chunkSize,
    totalChunks,
    fileSha256,
    chunkHashes,
    createdAt: nowIso
  }

  return { manifest, chunks }
}

type PendingFileTransfer = {
  manifest: P2pFileManifestPayload
  receivedChunks: Map<number, Uint8Array>
}

/**
 * Reassembles incoming private file chunks with per-chunk and full-file SHA-256 verification.
 */
export class P2pFileAssembler {
  private readonly pending = new Map<string, PendingFileTransfer>()

  registerManifest(manifest: P2pFileManifestPayload, peerId = ''): CompletedPrivateFile | null {
    if (
      manifest.chunkHashes.length !== manifest.totalChunks ||
      Math.ceil(manifest.totalBytes / manifest.chunkSize) !== manifest.totalChunks
    ) {
      throw new Error('File manifest chunk count does not match its declared size')
    }
    if (manifest.totalChunks === 0) {
      const empty = new Uint8Array(0)
      if (manifest.totalBytes !== 0 || sha256Hex(empty) !== manifest.fileSha256.toLowerCase()) {
        throw new Error('Empty file manifest SHA-256 mismatch')
      }
      return {
        transferId: manifest.transferId,
        fileName: manifest.fileName,
        mimeType: manifest.mimeType,
        totalBytes: 0,
        fileSha256: manifest.fileSha256,
        data: empty
      }
    }
    this.pending.set(JSON.stringify([peerId, manifest.transferId]), {
      manifest,
      receivedChunks: new Map()
    })
    return null
  }

  addChunk(chunk: P2pFileChunkPayload, peerId = ''): CompletedPrivateFile | null {
    const key = JSON.stringify([peerId, chunk.transferId])
    const entry = this.pending.get(key)
    if (!entry) {
      throw new Error(`Unknown private file transfer: ${chunk.transferId}`)
    }
    const { manifest, receivedChunks } = entry
    if (chunk.chunkIndex < 0 || chunk.chunkIndex >= manifest.totalChunks) {
      throw new Error(`Chunk index ${chunk.chunkIndex} out of range for ${chunk.transferId}`)
    }
    const expectedHash = manifest.chunkHashes[chunk.chunkIndex].toLowerCase()
    if (chunk.chunkSha256.toLowerCase() !== expectedHash) {
      throw new Error(`Chunk ${chunk.chunkIndex} declared hash does not match manifest`)
    }
    const bytes = new Uint8Array(Buffer.from(chunk.dataBase64, 'base64'))
    const expectedBytes = Math.min(
      manifest.chunkSize,
      manifest.totalBytes - chunk.chunkIndex * manifest.chunkSize
    )
    if (bytes.length !== expectedBytes) {
      throw new Error('File chunk size does not match its manifest')
    }
    const actualHash = sha256Hex(bytes)
    if (actualHash !== expectedHash) {
      throw new Error(`Chunk ${chunk.chunkIndex} SHA-256 verification failed`)
    }

    receivedChunks.set(chunk.chunkIndex, bytes)
    if (receivedChunks.size < manifest.totalChunks) {
      return null
    }

    const ordered: Buffer[] = []
    let totalBytes = 0
    for (let i = 0; i < manifest.totalChunks; i += 1) {
      const part = receivedChunks.get(i)
      if (!part) {
        return null
      }
      ordered.push(Buffer.from(part))
      totalBytes += part.length
    }

    const combined = new Uint8Array(Buffer.concat(ordered))
    if (totalBytes !== manifest.totalBytes) {
      this.pending.delete(key)
      throw new Error(
        `Reassembled file byte length mismatch (${totalBytes} !== ${manifest.totalBytes})`
      )
    }
    if (sha256Hex(combined) !== manifest.fileSha256.toLowerCase()) {
      this.pending.delete(key)
      throw new Error('Reassembled file full SHA-256 verification failed')
    }

    this.pending.delete(key)
    return {
      transferId: manifest.transferId,
      fileName: manifest.fileName,
      mimeType: manifest.mimeType,
      totalBytes,
      fileSha256: manifest.fileSha256,
      data: combined
    }
  }
}
