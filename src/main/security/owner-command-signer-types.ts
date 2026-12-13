import type { KeyObject } from 'node:crypto'
import type {
  OWNER_COMMAND_SIGNATURE_VERSION,
  WireOwnerCommandSignature
} from './owner-command-crypto'
import type { SigningSecretStore } from './owner-command-signer-storage'

export type OwnerCommandSignerOptions = {
  /** Defaults to this installation's key file. */
  filePath?: string
  /** Shared key adopted on a first run; defaults to the legacy path when `filePath` is unset. */
  legacyFilePath?: string | null
  deviceId?: string
  secretStore?: SigningSecretStore | null
  nowUnixSecs?: () => number
}
export type DeviceSigningKeyInfo = {
  deviceId: string
  publicKey: string
  publicKeyHex: string
  createdAt: number
}
export type SignOwnerCommandInput = {
  accountId: string
  signerDeviceId?: string
  conversationId: string
  botId: string
  promptOrPayload: string | Buffer
  nowUnixSecs?: number
  nonce?: string
}
export type OwnerCommandSignatureWire = WireOwnerCommandSignature & {
  signer_ed25519_pub: string
  signed_payload: string
  signed_at: number
}
export type SignedOwnerCommand = {
  version: typeof OWNER_COMMAND_SIGNATURE_VERSION
  accountId: string
  signerDeviceId: string
  signerEd25519Pub: string
  signerEd25519PubHex: string
  conversationId: string
  botId: string
  signedPayload: string
  payloadSha256: string
  signature: string
  signedAt: number
  nonce: string
  wire: OwnerCommandSignatureWire
}

export type LoadedKey = {
  filePath: string
  deviceId: string
  privateKey: KeyObject
  publicKeyRaw: Buffer
  createdAt: number
}
