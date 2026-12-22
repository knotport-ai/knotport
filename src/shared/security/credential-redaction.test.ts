import { describe, expect, it } from 'vitest'
import {
  isCredentialKey,
  redactCredentials,
  redactCredentialTokens,
  withoutCredentialFields
} from './credential-redaction'
import { SAMPLE_FILL as FILL, TOKEN_SAMPLES } from './credential-samples.fixture'

describe('credential redaction', () => {
  it.each(TOKEN_SAMPLES)('removes %s wherever it stands', (token) => {
    expect(redactCredentialTokens(`before ${token}, after`)).toBe('before [redacted], after')
    const nested = redactCredentials({ list: [{ note: `x ${token}` }], [token]: 1 })
    expect(JSON.stringify(nested)).not.toContain(token)
  })

  it('removes a bearer header whatever its token looks like', () => {
    expect(redactCredentialTokens(`Authorization: Bearer ${FILL}/${FILL}==`)).toBe(
      'Authorization: Bearer [redacted]'
    )
  })

  it('drops credential fields and keeps every other byte', () => {
    const message = { to: ['a@example.com'], body: 'The token ring is a network.', tokens: 12 }
    expect(
      withoutCredentialFields({ ...message, accessToken: 'x', nested: { secret: 'y' } })
    ).toEqual({ ...message, nested: {} })
    expect(redactCredentials(message)).toEqual(message)
    expect(isCredentialKey('pageToken')).toBe(false)
  })
})
