import { afterEach, describe, expect, it } from 'vitest'
import {
  closeUcpDeepLink,
  dispatchUcpDeepLink,
  getActiveUcpDeepLinkRequest,
  isUcpDeepLink,
  parseUcpDeepLink
} from './ucp-deep-link'

afterEach(() => {
  closeUcpDeepLink()
})

describe('ucp-deep-link', () => {
  it('parses account resource knotport:// URIs', () => {
    const result = parseUcpDeepLink('knotport://shu/coffee-shop')
    expect(result.ok).toBe(true)
    if (!result.ok) {
      return
    }
    expect(result.target.address).toEqual({
      kind: 'account_resource',
      handle: 'shu',
      resourceSlug: 'coffee-shop'
    })
    expect(result.target.formatted.knotportUri).toBe('knotport://shu/coffee-shop')
    expect(result.target.formatted.httpsUrl).toBe('https://knotport.com/@shu/coffee-shop')
  })

  it('parses group resource knotport:// URIs with unlisted token', () => {
    const result = parseUcpDeepLink(
      'knotport://group/ceramic-studio/store?token=kp_res_secretToken123'
    )
    expect(result.ok).toBe(true)
    if (!result.ok) {
      return
    }
    expect(result.target.address).toEqual({
      kind: 'group_resource',
      groupSlug: 'ceramic-studio',
      resourceSlug: 'store',
      token: 'kp_res_secretToken123'
    })
    expect(result.target.token).toBe('kp_res_secretToken123')
    expect(result.target.formatted.httpsUrl).toBe(
      'https://knotport.com/g/ceramic-studio/store?token=kp_res_secretToken123'
    )
  })

  it('rejects reserved non-UCP knotport:// authorities', () => {
    expect(isUcpDeepLink('knotport://bot/bot_123')).toBe(false)
    expect(isUcpDeepLink('knotport://pair?token=abc')).toBe(false)
    const bad = parseUcpDeepLink('knotport://settings/general')
    expect(bad.ok).toBe(false)
    if (!bad.ok) {
      expect(bad.code).toBe('RESERVED_AUTHORITY')
    }
  })

  it('dispatches valid deep links to the active inspector store and clears on close', () => {
    expect(getActiveUcpDeepLinkRequest()).toBeNull()

    const first = dispatchUcpDeepLink('knotport://group/ceramic-studio/store')
    expect(first.ok).toBe(true)
    const active = getActiveUcpDeepLinkRequest()
    expect(active?.target.formatted.knotportUri).toBe('knotport://group/ceramic-studio/store')

    const invalid = dispatchUcpDeepLink('http://example.com/nope')
    expect(invalid.ok).toBe(false)
    // Invalid dispatch does not overwrite the active request
    expect(getActiveUcpDeepLinkRequest()?.key).toBe(active?.key)

    closeUcpDeepLink()
    expect(getActiveUcpDeepLinkRequest()).toBeNull()
  })
})
