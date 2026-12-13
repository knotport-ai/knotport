import { createHash, createPublicKey, sign, verify, type KeyObject } from 'node:crypto'
import type {
  BotHostChallenge,
  BotHostEnvelope,
  BotHostOperation
} from '../../shared/conversations/bot-host-wire'

export function botHostKeyId(publicKey: Buffer): string {
  return createHash('sha256').update(publicKey).digest('base64url')
}

export function previewBotAdmissionSigner(privateKey: KeyObject) {
  type Proof = 'existing' | 'local'
  const bytes = (botId: string, enrollmentId: string, proof?: Proof) =>
    Buffer.from(
      `knotport.preview-bot-admission.v1\n${JSON.stringify(
        proof ? [botId, enrollmentId, proof] : [botId, enrollmentId]
      )}`
    )
  return {
    sign: (botId: string, enrollmentId: string, proof?: Proof) =>
      sign(null, bytes(botId, enrollmentId, proof), privateKey).toString('base64url'),
    verify: (botId: string, enrollmentId: string, signature: string, proof?: Proof) =>
      verify(
        null,
        bytes(botId, enrollmentId, proof),
        createPublicKey(privateKey),
        Buffer.from(signature, 'base64url')
      )
  }
}

export function signBotHostOperation(
  privateKey: KeyObject,
  operation: BotHostOperation,
  challenge: BotHostChallenge,
  payload: string
): BotHostEnvelope {
  const bytes = Buffer.from(payload, 'utf8')
  const transcript = [
    'knotport.bot-host.v1',
    challenge.audience,
    operation,
    challenge.challenge_id,
    challenge.nonce,
    challenge.host_key_id,
    challenge.account_id,
    challenge.device_id,
    challenge.representation_epoch,
    createHash('sha256').update(bytes).digest('hex')
  ].join('\n')
  return {
    challenge_id: challenge.challenge_id,
    payload: bytes.toString('base64url'),
    signature: sign(null, Buffer.from(transcript, 'ascii'), privateKey).toString('base64url')
  }
}
