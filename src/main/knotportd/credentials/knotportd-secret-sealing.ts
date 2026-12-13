import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  hkdfSync,
  randomBytes
} from 'node:crypto'

// Leading NUL keeps sealed files distinguishable from legacy plaintext credentials.
export const KNOTPORT_V2_SECRET_MAGIC = Buffer.from([0x00, 0x4f, 0x48, 0x01])
const MAGIC = KNOTPORT_V2_SECRET_MAGIC
const IV_BYTES = 12
const TAG_BYTES = 16
export const KNOTPORT_V2_SECRET_HEADER_BYTES = MAGIC.length + IV_BYTES + TAG_BYTES
const KEY_INFO = 'knotport-headless-secret-store/v1'

export const KNOTPORTD_MASTER_KEY_BYTES = 32

export function isKnotportdSealedSecret(sealed: Buffer): boolean {
  return (
    sealed.length >= KNOTPORT_V2_SECRET_HEADER_BYTES &&
    sealed.subarray(0, MAGIC.length).equals(MAGIC)
  )
}

/** Machine-specific records prevent hosts sharing a home from overwriting each other's keys. */
export function knotportdSecretStateFileName(machineId: string | null): string {
  const tag = createHash('sha256')
    .update(machineId ?? 'no-machine-id')
    .digest('hex')
    .slice(0, 16)
  return `knotportd-secret-store-${tag}.json`
}

/** Mix host binding into the key so a copied profile cannot unseal on another host. */
export function deriveKnotportdSealingKey(masterKey: Buffer, hostBinding: string): Buffer {
  return Buffer.from(
    hkdfSync('sha256', masterKey, hostBinding, KEY_INFO, KNOTPORTD_MASTER_KEY_BYTES)
  )
}

/** Detect wrong keys without needing a sealed credential sample. */
export function knotportdSealingKeyCheck(key: Buffer): string {
  return createHmac('sha256', key).update('knotport-headless-secret-store/check').digest('hex')
}

export function sealKnotportdSecret(key: Buffer, plainText: string): Buffer {
  const iv = randomBytes(IV_BYTES)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(MAGIC)
  const body = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()])
  return Buffer.concat([MAGIC, iv, cipher.getAuthTag(), body])
}

export function openKnotportdSecret(key: Buffer, sealed: Buffer): string {
  const header = MAGIC.length + IV_BYTES + TAG_BYTES
  if (sealed.length < header || !sealed.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw new Error('knotportd_secret_not_sealed_by_this_host')
  }
  const decipher = createDecipheriv(
    'aes-256-gcm',
    key,
    sealed.subarray(MAGIC.length, MAGIC.length + IV_BYTES)
  )
  decipher.setAAD(MAGIC)
  decipher.setAuthTag(sealed.subarray(MAGIC.length + IV_BYTES, header))
  return Buffer.concat([decipher.update(sealed.subarray(header)), decipher.final()]).toString(
    'utf8'
  )
}
