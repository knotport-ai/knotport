import { createPublicKey, sign, verify, type KeyObject } from 'node:crypto'
import type { ExpectedRuntimeSource } from '../../shared/remote-runtime/rpc/runtime-rpc-envelope'
import { LOCAL_RUNTIME_OWNER_NONCE } from '../../shared/rpc-contract/desktop-host-params'
import { botHostKeyId } from './bot-host-signature'

export const LOCAL_RUNTIME_OWNER_PROOF_METHOD = 'desktopHost.localOwnerProof'
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex')

export type LocalRuntimeOwnerProof = ExpectedRuntimeSource & {
  publicKey: string
  signature: string
}

export function localRuntimeOwnerProofMessage(
  nonce: string,
  source: ExpectedRuntimeSource
): Buffer {
  return Buffer.from(
    `knotport.mac-local-runtime-owner/v1\n${JSON.stringify([nonce, source.sourceId, source.runtimeId])}`
  )
}

export function signLocalRuntimeOwnerProof(
  key: { privateKey: KeyObject; publicKeyRaw: Buffer },
  nonce: string,
  source: ExpectedRuntimeSource
): LocalRuntimeOwnerProof {
  return {
    ...source,
    publicKey: key.publicKeyRaw.toString('base64url'),
    signature: sign(null, localRuntimeOwnerProofMessage(nonce, source), key.privateKey).toString(
      'base64url'
    )
  }
}

export function verifyLocalRuntimeOwnerProof(
  nonce: string,
  pinnedHostKey: string,
  expectedRuntimeId: string,
  proof: LocalRuntimeOwnerProof
): boolean {
  if (
    !LOCAL_RUNTIME_OWNER_NONCE.test(nonce) ||
    proof.runtimeId !== expectedRuntimeId ||
    typeof proof.sourceId !== 'string' ||
    proof.sourceId.length === 0 ||
    typeof proof.publicKey !== 'string' ||
    typeof proof.signature !== 'string'
  ) {
    return false
  }
  const raw = Buffer.from(proof.publicKey, 'base64url')
  const signature = Buffer.from(proof.signature, 'base64url')
  if (raw.length !== 32 || signature.length !== 64 || botHostKeyId(raw) !== pinnedHostKey) {
    return false
  }
  const key = createPublicKey({
    key: Buffer.concat([ED25519_SPKI_PREFIX, raw]),
    format: 'der',
    type: 'spki'
  })
  return verify(null, localRuntimeOwnerProofMessage(nonce, proof), key, signature)
}
