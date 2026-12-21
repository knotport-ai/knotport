import nacl from 'tweetnacl'
import {
  encodeMobileE2EEV2Transcript,
  selectMobileE2EEKex,
  validateMobileE2EEV2Handshake,
  type MobileE2EETransport,
  type MobileE2EEV2Cipher,
  type MobileE2EEV2Hello,
  type MobileE2EEV2Ready
} from '../../../../../shared/remote-runtime/e2ee/mobile-e2ee-v2-contract'
import {
  openMobileE2EEV2Frame,
  sealMobileE2EEV2Frame
} from '../../../../../shared/remote-runtime/e2ee/mobile-e2ee-v2-framing'
import { deriveSharedKey } from '../../../../../shared/remote-runtime/e2ee/node/e2ee-crypto'
import { deriveMobileE2EEV2KeySchedule } from '../../../../../shared/remote-runtime/e2ee/node/mobile-e2ee-v2-node-key-schedule'
import {
  deriveMobileE2EEV3Secret,
  MobileE2EEV3NodeSession,
  type MobileE2EELane
} from '../../../../../shared/remote-runtime/e2ee/node/mobile-e2ee-v3-node-session'
import {
  decodeNodeCanonicalBase64,
  openNodeAes256Gcm,
  sealNodeAes256Gcm
} from '../../../../../shared/remote-runtime/e2ee/node/paired-e2ee-node-primitives'
import { REMOTE_RUNTIME_MAX_OUTBOUND_JSON_BYTES } from '../../../../../shared/remote-runtime/remote-runtime-memory-limits'

const TEXT_DECODER = new TextDecoder()
const STRICT_UTF8_DECODER = new TextDecoder('utf-8', { fatal: true })

export const MAX_MOBILE_E2EE_HANDSHAKE_BYTES = 16 * 1024
const MOBILE_E2EE_V2_FRAME_OVERHEAD_BYTES = 82
export const MAX_MOBILE_E2EE_V2_TEXT_FRAME_BASE64_CHARACTERS =
  Math.ceil((REMOTE_RUNTIME_MAX_OUTBOUND_JSON_BYTES + MOBILE_E2EE_V2_FRAME_OVERHEAD_BYTES) / 3) * 4

export type DesktopMobileE2EEV2Context = {
  transport: MobileE2EETransport
  relayHostId?: string
}

export class DesktopMobileE2EEV2Session {
  private inboundCounter = 0n
  private outboundCounter = 0n

  private constructor(
    readonly ready: MobileE2EEV2Ready,
    readonly transcriptHashB64: string,
    private readonly keys:
      | { v3: MobileE2EEV3NodeSession }
      | { v2: ReturnType<typeof deriveMobileE2EEV2KeySchedule>; cipher: MobileE2EEV2Cipher }
  ) {}

  get hasLanes(): boolean {
    return 'v3' in this.keys
  }

  static create(args: {
    hello: unknown
    serverSecretKey: Uint8Array
    expectedContext: DesktopMobileE2EEV2Context
    randomBytes?: (length: number) => Uint8Array
  }): DesktopMobileE2EEV2Session | null {
    if (!hasExpectedContext(args.hello, args.expectedContext)) {
      return null
    }
    const hello = args.hello as MobileE2EEV2Hello
    const serverPublicKey = nacl.scalarMult.base(args.serverSecretKey)
    const randomBytes = args.randomBytes ?? ((length: number) => nacl.randomBytes(length))
    const offeredCiphers = Array.isArray(hello.capabilities?.ciphers)
      ? hello.capabilities.ciphers
      : undefined
    const kex = selectMobileE2EEKex(hello.capabilities)
    const selectedCipher: MobileE2EEV2Cipher | undefined =
      kex === 'ee-es-v3'
        ? 'aes-256-gcm'
        : offeredCiphers
          ? offeredCiphers.includes('aes-256-gcm')
            ? 'aes-256-gcm'
            : 'xsalsa20-poly1305'
          : undefined
    const ready: MobileE2EEV2Ready = {
      type: 'e2ee_ready',
      v: 2,
      desktopPublicKeyB64: Buffer.from(serverPublicKey).toString('base64'),
      clientNonceB64: hello.clientNonceB64,
      desktopNonceB64: Buffer.from(randomBytes(32)).toString('base64'),
      selection: {
        framing: 2,
        payloadKinds: ['text', 'binary'],
        ...(selectedCipher ? { cipher: selectedCipher } : {}),
        ...(kex ? { kex } : {})
      },
      context: hello.context
    }
    if (kex === 'ee-es-v3') {
      const ephemeral = nacl.box.keyPair()
      try {
        ready.desktopEphemeralPublicKeyB64 = Buffer.from(ephemeral.publicKey).toString('base64')
        const handshake = validateMobileE2EEV2Handshake(hello, ready)
        if (!handshake) {
          return null
        }
        const secret = deriveMobileE2EEV3Secret(
          ephemeral.secretKey,
          handshake.clientPublicKey,
          args.serverSecretKey,
          handshake.clientPublicKey
        )
        if (!secret) {
          return null
        }
        try {
          const v3 = new MobileE2EEV3NodeSession(
            secret,
            encodeMobileE2EEV2Transcript(handshake),
            'desktop-to-mobile'
          )
          return new DesktopMobileE2EEV2Session(ready, v3.transcriptHashB64, { v3 })
        } finally {
          secret.fill(0)
        }
      } finally {
        // The ephemeral scalar has no use after EE. Keep only the directional traffic keys.
        ephemeral.secretKey.fill(0)
      }
    }
    const handshake = validateMobileE2EEV2Handshake(hello, ready)
    if (!handshake) {
      return null
    }
    const sharedSecret = deriveSharedKey(args.serverSecretKey, handshake.clientPublicKey)
    try {
      const v2 = deriveMobileE2EEV2KeySchedule({
        sharedSecret,
        transcript: encodeMobileE2EEV2Transcript(handshake),
        clientNonce: handshake.clientNonce,
        desktopNonce: handshake.desktopNonce
      })
      return new DesktopMobileE2EEV2Session(
        ready,
        Buffer.from(v2.transcriptHash).toString('base64'),
        { v2, cipher: selectedCipher ?? 'xsalsa20-poly1305' }
      )
    } finally {
      sharedSecret.fill(0)
    }
  }

  sealText(plaintext: string, lane: MobileE2EELane = 0): string | Uint8Array {
    const sealed = this.seal(Buffer.from(plaintext, 'utf8'), 'text', lane)
    if (this.hasLanes) {
      return sealed
    }
    return Buffer.from(sealed.buffer, sealed.byteOffset, sealed.byteLength).toString('base64')
  }

  sealBinary(plaintext: Uint8Array, lane: MobileE2EELane = 1): Uint8Array {
    return this.seal(plaintext, 'binary', lane)
  }

  destroy(): void {
    if ('v3' in this.keys) {
      this.keys.v3.destroy()
    } else {
      this.keys.v2.mobileToDesktopKey.fill(0)
      this.keys.v2.desktopToMobileKey.fill(0)
    }
  }

  open(raw: string | Uint8Array): {
    payload: string | Uint8Array
    lane?: MobileE2EELane
  } | null {
    if ('v3' in this.keys) {
      const opened = typeof raw === 'string' ? null : this.keys.v3.open(raw)
      if (!opened || opened.kind === 'binary') {
        return opened
      }
      try {
        return { lane: opened.lane, payload: STRICT_UTF8_DECODER.decode(opened.payload) }
      } catch {
        return null
      }
    }
    const text = typeof raw === 'string'
    const frame = text
      ? decodeNodeCanonicalBase64(raw, MAX_MOBILE_E2EE_V2_TEXT_FRAME_BASE64_CHARACTERS)
      : raw
    if (!frame) {
      return null
    }
    const plaintext = openMobileE2EEV2Frame({
      frame,
      key: this.keys.v2.mobileToDesktopKey,
      sessionId: this.keys.v2.sessionId,
      direction: 'mobile-to-desktop',
      payloadKind: text ? 'text' : 'binary',
      expectedCounter: this.inboundCounter,
      cipher: this.keys.cipher,
      openAes256Gcm: openNodeAes256Gcm
    })
    if (plaintext) {
      this.inboundCounter++
    }
    return plaintext === null
      ? null
      : { payload: text ? TEXT_DECODER.decode(plaintext) : plaintext }
  }

  private seal(
    plaintext: Uint8Array,
    payloadKind: 'text' | 'binary',
    lane: MobileE2EELane
  ): Uint8Array {
    if ('v3' in this.keys) {
      return this.keys.v3.seal(plaintext, payloadKind, lane)
    }
    const frame = sealMobileE2EEV2Frame({
      payload: plaintext,
      key: this.keys.v2.desktopToMobileKey,
      sessionId: this.keys.v2.sessionId,
      direction: 'desktop-to-mobile',
      payloadKind,
      counter: this.outboundCounter,
      cipher: this.keys.cipher,
      sealAes256Gcm: sealNodeAes256Gcm
    })
    this.outboundCounter++
    return frame
  }
}

function hasExpectedContext(
  hello: unknown,
  expected: DesktopMobileE2EEV2Context
): hello is MobileE2EEV2Hello {
  if (typeof hello !== 'object' || hello === null || !('context' in hello)) {
    return false
  }
  const context = (hello as { context?: unknown }).context
  if (typeof context !== 'object' || context === null) {
    return false
  }
  const candidate = context as { transport?: unknown; relayHostId?: unknown }
  return (
    candidate.transport === expected.transport && candidate.relayHostId === expected.relayHostId
  )
}
