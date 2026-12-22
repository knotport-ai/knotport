import {
  createPublicKey,
  sign as cryptoSign,
  verify as cryptoVerify,
  type KeyObject
} from 'node:crypto'

const factMessage = (fact: string): Buffer => Buffer.from(`knotport-local-owner-queue/v1\0${fact}`)

export function signOwnerQueueFact(privateKey: KeyObject, fact: string): string {
  return cryptoSign(null, factMessage(fact), privateKey).toString('base64url')
}

export function verifyOwnerQueueFact(
  privateKey: KeyObject,
  fact: string,
  signature: string
): boolean {
  return (
    /^[A-Za-z0-9_-]{86}$/.test(signature) &&
    cryptoVerify(
      null,
      factMessage(fact),
      createPublicKey(privateKey),
      Buffer.from(signature, 'base64url')
    )
  )
}
