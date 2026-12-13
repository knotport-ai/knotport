import { createHash, createHmac, hkdfSync, randomBytes, verify } from 'node:crypto'
import nacl from 'tweetnacl'
import { z } from 'zod'
import type {
  NearbyBase,
  NearbyParticipant,
  NearbySignedPayload,
  NearbyTranscript
} from '../../../shared/conversations/nearby-people-proof'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { parseEd25519PublicKey } from '../../security/owner-command-crypto'

export const NEARBY_VISIBILITY_SECONDS = 300
export const NEARBY_REQUEST_SECONDS = 300
export const NEARBY_ATTESTATION_SECONDS = 590
export const NEARBY_MAX_MESSAGE = 4096
export const NEARBY_DOMAIN = 'knotport-nearby/v1'

export const nearbyTime = (): number => Math.floor(Date.now() / 1000)
export const nearbyNonce = (): string => randomBytes(32).toString('base64url')

function encode(value: readonly unknown[]): Buffer {
  return Buffer.from(JSON.stringify(value))
}

function binary(length: number) {
  return z.string().refine((value) => {
    if (value.length !== Math.ceil((length * 4) / 3) || !/^[\w-]+$/.test(value)) {
      return false
    }
    const bytes = Buffer.from(value, 'base64url')
    return bytes.length === length && bytes.toString('base64url') === value
  })
}

const key = lazyZodSchema(() => binary(32))
const signature = lazyZodSchema(() => binary(64))
const identifier = lazyZodSchema(() => z.string().regex(/^[\w-]{1,128}$/))
const expiresAt = lazyZodSchema(() => z.number().int().positive().max(Number.MAX_SAFE_INTEGER))
export const SessionId = lazyZodSchema(() =>
  z.string().regex(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/)
)
export const AttestationId = key
export const Attestation = lazyZodSchema(() =>
  z.object({
    participant: z.tuple([key, identifier, identifier, key, key]),
    expiresAt
  })
)
export type NearbyAttestation = z.infer<typeof Attestation>

export const Header = lazyZodSchema(() =>
  z.strictObject({
    v: z.literal(1),
    sessionId: SessionId,
    expiresAt,
    initiatorAttestationId: key,
    responderAttestationId: key
  })
)
export type NearbyHeader = z.infer<typeof Header>

export const Decision = lazyZodSchema(() => z.enum(['match', 'decline', 'cancel', 'mismatch']))
const Frame = lazyZodSchema(() =>
  z
    .tuple([z.literal('commit'), key, signature])
    .or(z.tuple([z.literal('challenge'), key, signature]))
    .or(z.tuple([z.literal('request'), key, signature]))
    .or(z.tuple([z.literal('receipt'), signature]))
    .or(z.tuple([z.literal('decision'), Decision, signature]))
)
export type NearbyFrame = z.infer<typeof Frame>

const Envelope = lazyZodSchema(() =>
  z.strictObject({
    nonce: binary(nacl.secretbox.nonceLength),
    ciphertext: z
      .string()
      .min(24)
      .max(NEARBY_MAX_MESSAGE)
      .regex(/^[\w-]+$/)
  })
)

export function validNearbyHeader(
  header: NearbyHeader,
  initiator: NearbyAttestation,
  responder: NearbyAttestation,
  now = nearbyTime()
): boolean {
  return (
    header.initiatorAttestationId === initiator.participant[0] &&
    header.responderAttestationId === responder.participant[0] &&
    initiator.participant[1] !== responder.participant[1] &&
    header.expiresAt > now &&
    header.expiresAt <=
      Math.min(now + NEARBY_REQUEST_SECONDS, initiator.expiresAt, responder.expiresAt)
  )
}

export function verifyNearbyProof(
  participant: NearbyParticipant,
  payload: NearbySignedPayload,
  proof: string
): boolean {
  return (
    signature.safeParse(proof).success &&
    verify(
      null,
      encode(payload),
      parseEd25519PublicKey(participant[3]),
      Buffer.from(proof, 'base64url')
    )
  )
}

export function nearbyCommitment(base: NearbyBase, nonce: string): string {
  return createHash('sha256')
    .update(encode(['commit', base, nonce]))
    .digest('base64url')
}

export function nearbyKeys(base: NearbyBase, secretKey: Uint8Array, peerKey: string) {
  const shared = nacl.scalarMult(secretKey, Buffer.from(peerKey, 'base64url'))
  if (shared.every((byte) => byte === 0)) {
    throw new Error('Invalid Nearby key agreement')
  }
  const salt = createHash('sha256').update(encode(base)).digest()
  const derive = (usage: 'frame' | 'sas') =>
    Buffer.from(hkdfSync('sha256', shared, salt, `${NEARBY_DOMAIN}/${usage}`, 32))
  try {
    return { frame: derive('frame'), sas: derive('sas') }
  } finally {
    shared.fill(0)
  }
}

export function nearbyCode(key: Buffer, transcript: NearbyTranscript): string {
  const number = createHmac('sha256', key).update(encode(transcript)).digest().readBigUInt64BE()
  return (number % 1_000_000n).toString().padStart(6, '0')
}

export function sealNearbyFrame(key: Uint8Array, frame: NearbyFrame): string {
  const nonce = randomBytes(nacl.secretbox.nonceLength)
  const ciphertext = nacl.secretbox(encode(frame), nonce, key)
  return JSON.stringify({
    nonce: nonce.toString('base64url'),
    ciphertext: Buffer.from(ciphertext).toString('base64url')
  })
}

export function openNearbyFrame(key: Uint8Array, message: string): NearbyFrame {
  const envelope = Envelope.parse(JSON.parse(message))
  const ciphertext = Buffer.from(envelope.ciphertext, 'base64url')
  if (ciphertext.toString('base64url') !== envelope.ciphertext) {
    throw new Error('Invalid Nearby frame encoding')
  }
  const plaintext = nacl.secretbox.open(ciphertext, Buffer.from(envelope.nonce, 'base64url'), key)
  if (!plaintext) {
    throw new Error('Invalid Nearby frame authentication')
  }
  return Frame.parse(JSON.parse(Buffer.from(plaintext).toString('utf8')))
}
