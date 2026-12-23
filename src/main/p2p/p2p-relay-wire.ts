import type WebSocket from 'ws'
import {
  buildRelayAuthSigningPayload,
  encodeBase64,
  signEd25519
} from '../../shared/p2p/p2p-crypto'
import type { P2pEndpointId } from '../../shared/p2p/p2p-endpoint'
import { P2pEncryptedEnvelopeSchema, type P2pEncryptedEnvelope } from '../../shared/p2p/p2p-wire'
import type { P2pPeerIdentityKeys } from './p2p-peer-identity-keys'

const WIRE_VERSION_V1 = 0x01
const FRAME_TYPE_CONTROL = 0x01
const FRAME_TYPE_RELAY_MESSAGE = 0x02
const FRAME_TYPE_RELAY_FILE_CHUNK = 0x03
const FRAME_TYPE_RELAY_CONTROL = 0x04

export type WssRelayClientOptions = {
  relayUrl: string
  localEndpointId: P2pEndpointId
  identityEd25519PubBase64: string
  identityEd25519Priv: Uint8Array
  /** Peer routes are bound to the peer's identity key, so sending needs it up front. */
  peerKeys: Pick<P2pPeerIdentityKeys, 'getKnown' | 'resolve'>
  autoReconnect?: boolean
  reconnectDelayMs?: number
}

export type PendingSendResult = { delivered: boolean; reason?: 'PEER_OFFLINE' | 'UNREACHABLE' }

export type PendingSendEntry = {
  targetRouteHex: string
  settled: boolean
  timer: ReturnType<typeof setTimeout>
  resolve: (res: PendingSendResult) => void
}

export type DecodedRelayFrame =
  | { type: 'control'; message: Record<string, unknown> }
  | {
      type: 'relay'
      kind: 'message' | 'file_chunk' | 'control'
      toRouteIdHex: string
      fromRouteIdHex: string
      payload: Buffer
    }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function rawWsDataToBuffer(data: WebSocket.RawData): Buffer {
  if (Buffer.isBuffer(data)) {
    return data
  }
  if (Array.isArray(data)) {
    return Buffer.concat(data)
  }
  return Buffer.from(data)
}

export function encodeRelayControlFrame(message: Record<string, unknown>): Buffer {
  const jsonBytes = Buffer.from(JSON.stringify(message), 'utf8')
  const frame = Buffer.allocUnsafe(2 + jsonBytes.length)
  frame[0] = WIRE_VERSION_V1
  frame[1] = FRAME_TYPE_CONTROL
  jsonBytes.copy(frame, 2)
  return frame
}

export function encodeRelayDataFrame(
  kind: 'message' | 'control',
  toRouteId: Uint8Array,
  fromRouteId: Uint8Array,
  payload: Uint8Array
): Buffer {
  const frameType = kind === 'message' ? FRAME_TYPE_RELAY_MESSAGE : FRAME_TYPE_RELAY_CONTROL
  const frame = Buffer.allocUnsafe(2 + 32 + 32 + payload.length)
  frame[0] = WIRE_VERSION_V1
  frame[1] = frameType
  Buffer.from(toRouteId).copy(frame, 2)
  Buffer.from(fromRouteId).copy(frame, 34)
  Buffer.from(payload).copy(frame, 66)
  return frame
}

export function decodeRelayFrame(raw: Buffer): DecodedRelayFrame | null {
  if (raw.length < 2 || raw[0] !== WIRE_VERSION_V1) {
    return null
  }
  const frameType = raw[1]
  const body = raw.subarray(2)
  if (frameType === FRAME_TYPE_CONTROL) {
    try {
      const parsed: unknown = JSON.parse(body.toString('utf8'))
      return isRecord(parsed) ? { type: 'control', message: parsed } : null
    } catch {
      return null
    }
  }
  if (frameType === FRAME_TYPE_RELAY_MESSAGE || frameType === FRAME_TYPE_RELAY_CONTROL) {
    if (body.length < 64) {
      return null
    }
    return {
      type: 'relay',
      kind: frameType === FRAME_TYPE_RELAY_MESSAGE ? 'message' : 'control',
      toRouteIdHex: body.subarray(0, 32).toString('hex'),
      fromRouteIdHex: body.subarray(32, 64).toString('hex'),
      payload: Buffer.from(body.subarray(64))
    }
  }
  if (frameType === FRAME_TYPE_RELAY_FILE_CHUNK && body.length >= 80) {
    return {
      type: 'relay',
      kind: 'file_chunk',
      toRouteIdHex: body.subarray(0, 32).toString('hex'),
      fromRouteIdHex: body.subarray(32, 64).toString('hex'),
      payload: Buffer.from(body.subarray(80))
    }
  }
  return null
}

export function settlePendingSend(
  entry: PendingSendEntry | undefined,
  result: PendingSendResult
): boolean {
  if (!entry || entry.settled) {
    return false
  }
  entry.settled = true
  clearTimeout(entry.timer)
  entry.resolve(result)
  return true
}

export function encodeRelayAuthFrame(
  nonceBase64: string,
  options: Pick<
    WssRelayClientOptions,
    'localEndpointId' | 'identityEd25519PubBase64' | 'identityEd25519Priv'
  >
): Buffer {
  const nonceBytes = new Uint8Array(Buffer.from(nonceBase64, 'base64'))
  const sig = signEd25519(
    options.identityEd25519Priv,
    buildRelayAuthSigningPayload(nonceBytes, options.localEndpointId)
  )
  return encodeRelayControlFrame({
    type: 'auth',
    endpoint_id: options.localEndpointId,
    identity_ed25519_pub: options.identityEd25519PubBase64,
    signature: encodeBase64(sig)
  })
}

export function tryParseRelayEnvelope(payload: Buffer): P2pEncryptedEnvelope | null {
  try {
    const parsed: unknown = JSON.parse(payload.toString('utf8'))
    return P2pEncryptedEnvelopeSchema.parse(parsed)
  } catch {
    return null
  }
}
