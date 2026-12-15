import { createCipheriv, pbkdf2, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import {
  LAN_PAIRING_CLAIM_ID_BYTES,
  LAN_PAIRING_CODE_ALPHABET,
  LAN_PAIRING_CODE_LENGTH,
  LAN_PAIRING_KDF_ITERATIONS,
  LAN_PAIRING_KDF_SALT,
  LAN_PAIRING_KEY_BYTES,
  LAN_PAIRING_PATH_PREFIX,
  type LanPairingSealedOffer
} from '../../../../../shared/remote-runtime/pairing/lan-pairing-code'

const derive = promisify(pbkdf2)
// A wrong claim id costs the asker nothing to send, so a burst of them retires the code.
const MAX_WRONG_CLAIMS = 40

type Published = {
  code: string
  pairingUrl: string
  expiresAt: number | null
  claimId: Buffer
  key: Buffer
  wrongClaims: number
}

let published: Published | null = null

function mintCode(): string {
  let code = ''
  for (let index = 0; index < LAN_PAIRING_CODE_LENGTH; index += 1) {
    code += LAN_PAIRING_CODE_ALPHABET[randomInt(LAN_PAIRING_CODE_ALPHABET.length)]
  }
  return code
}

/** The code that currently stands for this offer; the same offer keeps its code until it is retired. */
export async function publishLanPairingCode(
  pairingUrl: string,
  expiresAt: number | null
): Promise<string> {
  if (published?.pairingUrl === pairingUrl && published.wrongClaims < MAX_WRONG_CLAIMS) {
    published.expiresAt = expiresAt
    return published.code
  }
  const code = mintCode()
  const bytes = await derive(
    code,
    LAN_PAIRING_KDF_SALT,
    LAN_PAIRING_KDF_ITERATIONS,
    LAN_PAIRING_CLAIM_ID_BYTES + LAN_PAIRING_KEY_BYTES,
    'sha256'
  )
  published = {
    code,
    pairingUrl,
    expiresAt,
    claimId: bytes.subarray(0, LAN_PAIRING_CLAIM_ID_BYTES),
    key: bytes.subarray(LAN_PAIRING_CLAIM_ID_BYTES),
    wrongClaims: 0
  }
  return code
}

export function retireLanPairingCode(): void {
  published = null
}

/** Answers `GET /pair/lan/<claim id hex>`; null means the path is not a claim. */
export function answerLanPairingClaim(
  pathname: string,
  now = Date.now()
): { status: 200; body: LanPairingSealedOffer } | { status: 404 } | null {
  if (!pathname.startsWith(LAN_PAIRING_PATH_PREFIX)) {
    return null
  }
  const claim = pathname.slice(LAN_PAIRING_PATH_PREFIX.length)
  const current = published
  if (
    !current ||
    !/^[0-9a-f]+$/.test(claim) ||
    claim.length !== LAN_PAIRING_CLAIM_ID_BYTES * 2 ||
    (current.expiresAt !== null && current.expiresAt <= now)
  ) {
    return { status: 404 }
  }
  if (!timingSafeEqual(Buffer.from(claim, 'hex'), current.claimId)) {
    current.wrongClaims += 1
    if (current.wrongClaims >= MAX_WRONG_CLAIMS) {
      published = null
    }
    return { status: 404 }
  }
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', current.key, iv)
  const sealed = Buffer.concat([
    iv,
    cipher.update(current.pairingUrl, 'utf8'),
    cipher.final(),
    cipher.getAuthTag()
  ])
  return { status: 200, body: { v: 1, sealed: sealed.toString('base64') } }
}
