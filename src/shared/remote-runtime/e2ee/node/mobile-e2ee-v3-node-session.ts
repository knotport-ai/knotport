import { createHash, hkdfSync } from 'node:crypto'
import nacl from 'tweetnacl'
import type { MobileE2EEPayloadKind } from '../mobile-e2ee-v2-contract'
import type { MobileE2EEDirection } from '../mobile-e2ee-v2-framing'
import { openNodeAes256Gcm, sealNodeAes256Gcm } from './paired-e2ee-node-primitives'

export type MobileE2EELane = 0 | 1 | 2
const LANES = [0, 1, 2] as const
const HEADER_BYTES = 16
const AEAD_OVERHEAD_BYTES = 28
export const MOBILE_E2EE_V3_FRAME_OVERHEAD_BYTES = HEADER_BYTES + AEAD_OVERHEAD_BYTES
const REKEY_LIMITS = { ageMs: 24 * 60 * 60 * 1000, bytes: 2 ** 30, frames: 2 ** 20 }
const MAX_EPOCH = 0xffffffff

type LaneState = {
  key: Buffer
  epoch: number
  frames: number
  bytes: number
  startedAt: number
}

function deriveKey(secret: Uint8Array, salt: Uint8Array, label: string): Buffer {
  return Buffer.from(hkdfSync('sha256', secret, salt, label, 32))
}

export function deriveMobileE2EEV3Secret(
  ephemeralSecretKey: Uint8Array,
  ephemeralPeerKey: Uint8Array,
  staticExchangeSecretKey: Uint8Array,
  staticExchangePeerKey: Uint8Array
): Buffer | null {
  const ee = nacl.scalarMult(ephemeralSecretKey, ephemeralPeerKey)
  const es = nacl.scalarMult(staticExchangeSecretKey, staticExchangePeerKey)
  try {
    // RFC 7748's all-zero check rejects low-order peer inputs before key derivation.
    return ee.every((byte) => byte === 0) || es.every((byte) => byte === 0)
      ? null
      : Buffer.concat([ee, es])
  } finally {
    ee.fill(0)
    es.fill(0)
  }
}

export class MobileE2EEV3NodeSession {
  readonly transcriptHashB64: string
  private readonly sessionId: Buffer
  private readonly outbound: LaneState[]
  private readonly inbound: LaneState[]
  private destroyed = false

  constructor(
    secret: Uint8Array,
    transcript: Uint8Array,
    private readonly outboundDirection: MobileE2EEDirection,
    private readonly now = Date.now,
    private readonly limits = REKEY_LIMITS
  ) {
    const hash = createHash('sha256').update(transcript).digest()
    this.transcriptHashB64 = hash.toString('base64')
    this.sessionId = deriveKey(secret, hash, 'knotport-mobile-e2ee/v3/session-id')
    const makeLanes = (direction: MobileE2EEDirection): LaneState[] =>
      LANES.map((lane) =>
        this.state(deriveKey(secret, hash, `knotport-mobile-e2ee/v3/${direction}/${lane}`), 0)
      )
    this.outbound = makeLanes(outboundDirection)
    this.inbound = makeLanes(oppositeDirection(outboundDirection))
  }

  seal(payload: Uint8Array, kind: MobileE2EEPayloadKind, lane: MobileE2EELane): Uint8Array {
    if (this.destroyed) {
      throw new Error('E2EE session is closed')
    }
    let state = this.outbound[lane]!
    if (
      this.needsRekey(state, payload.byteLength) ||
      this.now() - state.startedAt >= this.limits.ageMs
    ) {
      if (state.epoch === MAX_EPOCH) {
        throw new Error('E2EE key epochs exhausted')
      }
      const next = this.nextState(state)
      state.key.fill(0)
      state = next
      this.outbound[lane] = state
    }
    const header = Buffer.alloc(HEADER_BYTES)
    header[0] = 3
    header[1] = lane
    header.writeUInt16BE(kind === 'binary' ? 1 : 0, 2)
    header.writeUInt32BE(state.epoch, 4)
    header.writeBigUInt64BE(BigInt(state.frames), 8)
    const sealed = sealNodeAes256Gcm(
      payload,
      this.iv(state),
      state.key,
      this.aad(header, this.outboundDirection, kind)
    )
    state.frames++
    state.bytes += payload.byteLength
    return Buffer.concat([header, sealed])
  }

  open(frame: Uint8Array): {
    payload: Uint8Array
    kind: MobileE2EEPayloadKind
    lane: MobileE2EELane
  } | null {
    const lane = frame[1]
    if (
      this.destroyed ||
      frame.byteLength < MOBILE_E2EE_V3_FRAME_OVERHEAD_BYTES ||
      frame[0] !== 3 ||
      (lane !== 0 && lane !== 1 && lane !== 2)
    ) {
      return null
    }
    const header = Buffer.from(frame.buffer, frame.byteOffset, HEADER_BYTES)
    const flags = header.readUInt16BE(2)
    if (flags !== 0 && flags !== 1) {
      return null
    }
    const kind: MobileE2EEPayloadKind = flags === 0 ? 'text' : 'binary'
    const current = this.inbound[lane]!
    const epoch = header.readUInt32BE(4)
    if (epoch !== current.epoch && epoch !== current.epoch + 1) {
      return null
    }
    const candidate = epoch === current.epoch ? current : this.nextState(current)
    const iv = this.iv(candidate)
    const bytes = frame.byteLength - MOBILE_E2EE_V3_FRAME_OVERHEAD_BYTES
    const payload =
      header.readBigUInt64BE(8) === BigInt(candidate.frames) &&
      !this.needsRekey(candidate, bytes) &&
      iv.every((byte, index) => frame[HEADER_BYTES + index] === byte)
        ? openNodeAes256Gcm(
            frame.subarray(HEADER_BYTES),
            iv,
            candidate.key,
            this.aad(header, oppositeDirection(this.outboundDirection), kind)
          )
        : null
    if (!payload) {
      if (candidate !== current) {
        candidate.key.fill(0)
      }
      return null
    }
    if (candidate !== current) {
      current.key.fill(0)
      this.inbound[lane] = candidate
    }
    candidate.frames++
    candidate.bytes += bytes
    return { payload, kind, lane }
  }

  destroy(): void {
    this.destroyed = true
    for (const state of [...this.outbound, ...this.inbound]) {
      state.key.fill(0)
    }
  }

  private needsRekey(state: LaneState, bytes: number): boolean {
    return (
      state.frames >= this.limits.frames ||
      (state.frames > 0 &&
        (state.bytes >= this.limits.bytes || state.bytes + bytes > this.limits.bytes))
    )
  }

  private state(key: Buffer, epoch: number): LaneState {
    return { key, epoch, frames: 0, bytes: 0, startedAt: this.now() }
  }

  private nextState(state: LaneState): LaneState {
    return this.state(deriveKey(state.key, new Uint8Array(), 'rekey'), state.epoch + 1)
  }

  private iv(state: LaneState): Buffer {
    const iv = Buffer.alloc(12)
    iv.writeBigUInt64BE(BigInt(state.frames), 4)
    return iv
  }

  private aad(
    header: Uint8Array,
    direction: MobileE2EEDirection,
    kind: MobileE2EEPayloadKind
  ): Buffer {
    return Buffer.concat([
      this.sessionId,
      header,
      Uint8Array.of(direction === 'mobile-to-desktop' ? 0 : 1, kind === 'text' ? 0 : 1)
    ])
  }
}

function oppositeDirection(direction: MobileE2EEDirection): MobileE2EEDirection {
  return direction === 'desktop-to-mobile' ? 'mobile-to-desktop' : 'desktop-to-mobile'
}
