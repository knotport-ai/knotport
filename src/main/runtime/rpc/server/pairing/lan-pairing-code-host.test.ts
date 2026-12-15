import { createDecipheriv, pbkdf2Sync } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import {
  LAN_PAIRING_KDF_ITERATIONS,
  LAN_PAIRING_KDF_SALT,
  formatLanPairingCode,
  normalizeLanPairingCode
} from '../../../../../shared/remote-runtime/pairing/lan-pairing-code'
import {
  answerLanPairingClaim,
  publishLanPairingCode,
  retireLanPairingCode
} from './lan-pairing-code-host'

function phoneSide(code: string): { claimId: string; key: Buffer } {
  const bytes = pbkdf2Sync(code, LAN_PAIRING_KDF_SALT, LAN_PAIRING_KDF_ITERATIONS, 48, 'sha256')
  return { claimId: bytes.subarray(0, 16).toString('hex'), key: bytes.subarray(16) }
}

describe('LAN pairing code', () => {
  afterEach(retireLanPairingCode)

  it('gives the offer only to a phone that knows the code', async () => {
    const url = 'knotport://pair?code=abc'
    const code = await publishLanPairingCode(url, Date.now() + 60_000)
    expect(normalizeLanPairingCode(formatLanPairingCode(code).toLowerCase())).toBe(code)
    expect(await publishLanPairingCode(url, null)).toBe(code)

    const { claimId, key } = phoneSide(code)
    const answer = answerLanPairingClaim(`/pair/lan/${claimId}`)
    expect(answer?.status).toBe(200)
    const sealed = Buffer.from((answer as { body: { sealed: string } }).body.sealed, 'base64')
    const opener = createDecipheriv('aes-256-gcm', key, sealed.subarray(0, 12))
    opener.setAuthTag(sealed.subarray(sealed.length - 16))
    const opened = Buffer.concat([
      opener.update(sealed.subarray(12, sealed.length - 16)),
      opener.final()
    ])
    expect(opened.toString('utf8')).toBe(url)

    expect(answerLanPairingClaim(`/pair/lan/${'0'.repeat(32)}`)).toEqual({ status: 404 })
    expect(answerLanPairingClaim('/pair/lan/nope')).toEqual({ status: 404 })
    expect(answerLanPairingClaim('/web-index.html')).toBeNull()
  })

  it('stops answering once the offer expires or the code is guessed at too often', async () => {
    const code = await publishLanPairingCode('knotport://pair?code=abc', 1_000)
    const { claimId } = phoneSide(code)
    expect(answerLanPairingClaim(`/pair/lan/${claimId}`, 2_000)).toEqual({ status: 404 })

    const next = await publishLanPairingCode('knotport://pair?code=def', null)
    for (let attempt = 0; attempt < 40; attempt += 1) {
      answerLanPairingClaim(`/pair/lan/${attempt.toString(16).padStart(32, '0')}`)
    }
    expect(answerLanPairingClaim(`/pair/lan/${phoneSide(next).claimId}`)).toEqual({ status: 404 })
  })
})
