import {
  createCipheriv,
  createDecipheriv,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  sign as cryptoSign,
  verify as cryptoVerify,
  type KeyObject
} from 'node:crypto'

export type RawKeyPair = {
  publicKey: Uint8Array
  privateKey: Uint8Array
}

// ASN.1 DER prefixes for raw 32-byte Ed25519 and X25519 keys.
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex')
const ED25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex')
const X25519_SPKI_PREFIX = Buffer.from('302a300506032b656e032100', 'hex')
const X25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b656e04220420', 'hex')

const SPK_SIGN_DOMAIN = Buffer.from('knotport-p2p-spk/v1\0', 'utf8')
const RELAY_AUTH_DOMAIN = Buffer.from('knotport-relay-auth/v1\0', 'utf8')
const AES_GCM_NONCE_BYTES = 12
const AES_GCM_TAG_BYTES = 16

function assertKeyLength(bytes: Uint8Array, label: string): void {
  if (bytes.length !== 32) {
    throw new Error(`${label} must be 32 bytes, received ${bytes.length}`)
  }
}

function ed25519PublicKeyFromRaw(raw: Uint8Array): KeyObject {
  assertKeyLength(raw, 'Ed25519 public key')
  return createPublicKey({
    key: Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(raw)]),
    format: 'der',
    type: 'spki'
  })
}

function ed25519PrivateKeyFromRaw(raw: Uint8Array): KeyObject {
  assertKeyLength(raw, 'Ed25519 private key')
  return createPrivateKey({
    key: Buffer.concat([ED25519_PKCS8_PREFIX, Buffer.from(raw)]),
    format: 'der',
    type: 'pkcs8'
  })
}

function x25519PublicKeyFromRaw(raw: Uint8Array): KeyObject {
  assertKeyLength(raw, 'X25519 public key')
  return createPublicKey({
    key: Buffer.concat([X25519_SPKI_PREFIX, Buffer.from(raw)]),
    format: 'der',
    type: 'spki'
  })
}

function x25519PrivateKeyFromRaw(raw: Uint8Array): KeyObject {
  assertKeyLength(raw, 'X25519 private key')
  return createPrivateKey({
    key: Buffer.concat([X25519_PKCS8_PREFIX, Buffer.from(raw)]),
    format: 'der',
    type: 'pkcs8'
  })
}

export function generateEd25519KeyPair(): RawKeyPair {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const spki = publicKey.export({ format: 'der', type: 'spki' })
  const pkcs8 = privateKey.export({ format: 'der', type: 'pkcs8' })
  return {
    publicKey: new Uint8Array(spki.subarray(-32)),
    privateKey: new Uint8Array(pkcs8.subarray(-32))
  }
}

export function generateX25519KeyPair(): RawKeyPair {
  const { publicKey, privateKey } = generateKeyPairSync('x25519')
  const spki = publicKey.export({ format: 'der', type: 'spki' })
  const pkcs8 = privateKey.export({ format: 'der', type: 'pkcs8' })
  return {
    publicKey: new Uint8Array(spki.subarray(-32)),
    privateKey: new Uint8Array(pkcs8.subarray(-32))
  }
}

export function signEd25519(privateKeyRaw: Uint8Array, message: Uint8Array): Uint8Array {
  const keyObj = ed25519PrivateKeyFromRaw(privateKeyRaw)
  return new Uint8Array(cryptoSign(null, Buffer.from(message), keyObj))
}

export function verifyEd25519(
  publicKeyRaw: Uint8Array,
  message: Uint8Array,
  signature: Uint8Array
): boolean {
  if (publicKeyRaw.length !== 32 || signature.length !== 64) {
    return false
  }
  try {
    const keyObj = ed25519PublicKeyFromRaw(publicKeyRaw)
    return cryptoVerify(null, Buffer.from(message), keyObj, Buffer.from(signature))
  } catch {
    return false
  }
}

export function x25519Dh(privateKeyRaw: Uint8Array, publicKeyRaw: Uint8Array): Uint8Array {
  const priv = x25519PrivateKeyFromRaw(privateKeyRaw)
  const pub = x25519PublicKeyFromRaw(publicKeyRaw)
  return new Uint8Array(diffieHellman({ privateKey: priv, publicKey: pub }))
}

export function hkdfSha256(
  ikm: Uint8Array,
  salt: Uint8Array,
  info: Uint8Array,
  length: number
): Uint8Array {
  return new Uint8Array(
    hkdfSync('sha256', Buffer.from(ikm), Buffer.from(salt), Buffer.from(info), length)
  )
}

export function aeadEncrypt(
  key: Uint8Array,
  plaintext: Uint8Array,
  aad: Uint8Array,
  nonce?: Uint8Array
): { ciphertext: Uint8Array; nonce: Uint8Array } {
  assertKeyLength(key, 'AEAD key')
  const iv = nonce ? Buffer.from(nonce) : randomBytes(AES_GCM_NONCE_BYTES)
  if (iv.length !== AES_GCM_NONCE_BYTES) {
    throw new Error(`AEAD nonce must be ${AES_GCM_NONCE_BYTES} bytes, received ${iv.length}`)
  }
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(key), iv)
  cipher.setAAD(Buffer.from(aad))
  const encrypted = Buffer.concat([cipher.update(Buffer.from(plaintext)), cipher.final()])
  const tag = cipher.getAuthTag()
  return {
    ciphertext: new Uint8Array(Buffer.concat([encrypted, tag])),
    nonce: new Uint8Array(iv)
  }
}

export function aeadDecrypt(
  key: Uint8Array,
  ciphertextWithTag: Uint8Array,
  aad: Uint8Array,
  nonce: Uint8Array
): Uint8Array {
  assertKeyLength(key, 'AEAD key')
  if (nonce.length !== AES_GCM_NONCE_BYTES) {
    throw new Error(`AEAD nonce must be ${AES_GCM_NONCE_BYTES} bytes, received ${nonce.length}`)
  }
  if (ciphertextWithTag.length < AES_GCM_TAG_BYTES) {
    throw new Error('Ciphertext truncated below authentication tag length')
  }
  const body = Buffer.from(
    ciphertextWithTag.subarray(0, ciphertextWithTag.length - AES_GCM_TAG_BYTES)
  )
  const tag = Buffer.from(ciphertextWithTag.subarray(ciphertextWithTag.length - AES_GCM_TAG_BYTES))
  const decipher = createDecipheriv('aes-256-gcm', Buffer.from(key), Buffer.from(nonce))
  decipher.setAAD(Buffer.from(aad))
  decipher.setAuthTag(tag)
  return new Uint8Array(Buffer.concat([decipher.update(body), decipher.final()]))
}

function buildSpkSignPayload(
  endpointId: string,
  signedPreKeyId: number,
  signedPreKeyPub: Uint8Array
): Buffer {
  const idBuf = Buffer.alloc(4)
  idBuf.writeInt32BE(signedPreKeyId | 0, 0)
  return Buffer.concat([
    SPK_SIGN_DOMAIN,
    Buffer.from(endpointId, 'utf8'),
    Buffer.from([0]),
    idBuf,
    Buffer.from(signedPreKeyPub)
  ])
}

export function buildRelayAuthSigningPayload(nonce: Uint8Array, endpointId: string): Uint8Array {
  return new Uint8Array(
    Buffer.concat([
      RELAY_AUTH_DOMAIN,
      Buffer.from(nonce),
      Buffer.from([0]),
      Buffer.from(endpointId, 'utf8')
    ])
  )
}

export function signPreKey(
  identityEd25519Priv: Uint8Array,
  signedPreKeyPub: Uint8Array,
  signedPreKeyId: number,
  endpointId: string
): Uint8Array {
  assertKeyLength(signedPreKeyPub, 'Signed pre-key public key')
  return signEd25519(
    identityEd25519Priv,
    buildSpkSignPayload(endpointId, signedPreKeyId, signedPreKeyPub)
  )
}

export function verifySignedPreKey(
  identityEd25519Pub: Uint8Array,
  signedPreKeyPub: Uint8Array,
  signedPreKeyId: number,
  signature: Uint8Array,
  endpointId: string
): boolean {
  if (signedPreKeyPub.length !== 32) {
    return false
  }
  return verifyEd25519(
    identityEd25519Pub,
    buildSpkSignPayload(endpointId, signedPreKeyId, signedPreKeyPub),
    signature
  )
}

export function decodeBase64Key(encoded: string, label: string): Uint8Array {
  const raw = new Uint8Array(Buffer.from(encoded, 'base64'))
  assertKeyLength(raw, label)
  return raw
}

export function encodeBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64')
}
