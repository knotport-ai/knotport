import { createHmac, randomBytes } from 'node:crypto'

const PROCESS_EPHEMERAL_HMAC_KEY = randomBytes(32)

/** Salted per-process HMAC-SHA256 digest for local cache and provenance equality keys. */
export function hmacProvenanceDigest(
  value: string,
  key: Buffer = PROCESS_EPHEMERAL_HMAC_KEY
): string {
  return createHmac('sha256', key).update(value, 'utf8').digest('hex')
}
