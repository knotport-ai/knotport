/**
 * LAN pairing by a short code. The desktop shows the code; a phone on the same network derives a
 * claim id and a key from it, asks each candidate host for the sealed offer by claim id, and opens
 * the answer with the key. The code never crosses the network, and a host that does not know the
 * code can neither answer nor learn it without brute-forcing the slow derivation.
 */
export const LAN_PAIRING_PATH_PREFIX = '/pair/lan/'
export const LAN_PAIRING_KDF_SALT = 'knotport-lan-pairing/v1'
export const LAN_PAIRING_KDF_ITERATIONS = 600_000
export const LAN_PAIRING_CLAIM_ID_BYTES = 16
export const LAN_PAIRING_KEY_BYTES = 32
export const LAN_PAIRING_CODE_LENGTH = 8
// No 0/O, 1/I/L: the code is read off one screen and typed on another.
export const LAN_PAIRING_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'

/** Uppercases and drops separators, so `abcd-efgh` and `ABCDEFGH` are one code. */
export function normalizeLanPairingCode(input: string): string | null {
  const code = input.toUpperCase().replace(/[\s-]/g, '')
  if (code.length !== LAN_PAIRING_CODE_LENGTH) {
    return null
  }
  for (const character of code) {
    if (!LAN_PAIRING_CODE_ALPHABET.includes(character)) {
      return null
    }
  }
  return code
}

export function formatLanPairingCode(code: string): string {
  return `${code.slice(0, 4)}-${code.slice(4)}`
}

export type LanPairingSealedOffer = {
  v: 1
  /** base64 of iv (12 bytes) ‖ AES-256-GCM ciphertext ‖ tag (16 bytes); plaintext is the pairing URL. */
  sealed: string
}
