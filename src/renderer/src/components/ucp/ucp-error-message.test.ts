import { describe, expect, it } from 'vitest'
import type { Translate } from '@/i18n/use-translate'
import { sanitizeKnotportNetworkError, type KnotportNetworkErrorContext } from './ucp-error-message'

const identityTranslate: Translate = ((_key: string, defaultValue?: string) =>
  defaultValue ?? _key) as Translate

describe('sanitizeKnotportNetworkError', () => {
  it('never leaks UCP, Unknown method, RPC, or raw transport text across any context', () => {
    const rawErrors: unknown[] = [
      new Error('Unknown method: ucp.resources.discover'),
      new Error('method_not_found: Unknown method: ucp.resources.publish'),
      new Error('UCP network service is not available on this host.'),
      new Error('RPC error: ucp.checkouts.approve failed with HTTP 500'),
      new Error('Error: ECONNREFUSED 127.0.0.1:27081\n    at fetch (node:internal/fetch)'),
      new Error('Invalid RFC 9421 signature for ucp.resources.resolve'),
      'Unknown method: ucp.resources.list',
      { message: 'ucp.store.listProducts failed' },
      null
    ]
    const contexts: KnotportNetworkErrorContext[] = [
      'discover',
      'publish',
      'update',
      'unpublish',
      'inspect',
      'checkout'
    ]

    for (const context of contexts) {
      for (const rawError of rawErrors) {
        const message = sanitizeKnotportNetworkError(rawError, context, identityTranslate)
        expect(message.length).toBeGreaterThan(0)
        expect(message).not.toMatch(/ucp/i)
        expect(message).not.toMatch(/unknown method/i)
        expect(message).not.toMatch(/method_not_found/i)
        expect(message).not.toMatch(/econnrefused/i)
        expect(message).not.toMatch(/rfc\s*9421/i)
        expect(message).not.toContain('127.0.0.1')
      }
    }
  })

  it('maps known user-actionable errors to friendly Knotport Network copy', () => {
    expect(
      sanitizeKnotportNetworkError(
        new Error('Sign in to Knotport to publish outside your local network.'),
        'publish',
        identityTranslate
      )
    ).toBe('Sign in to Knotport to publish outside your local network.')

    expect(
      sanitizeKnotportNetworkError(
        new Error('HTTP 409 slug_taken: resource slug already exists'),
        'publish',
        identityTranslate
      )
    ).toContain('slug is already in use')

    expect(
      sanitizeKnotportNetworkError(
        new Error('fetch failed: ECONNREFUSED 127.0.0.1:27081'),
        'discover',
        identityTranslate
      )
    ).toBe("Couldn't reach Knotport Network right now. Check your connection and try again.")

    expect(
      sanitizeKnotportNetworkError(
        new Error('knotport_cloud_request_failed_409'),
        'publish',
        identityTranslate
      )
    ).toContain('slug is already in use')

    expect(
      sanitizeKnotportNetworkError(
        new Error('knotport_cloud_request_failed_401'),
        'publish',
        identityTranslate
      )
    ).toBe('Sign in to Knotport to continue.')

    expect(
      sanitizeKnotportNetworkError(
        new Error('knotport_cloud_request_failed_429'),
        'publish',
        identityTranslate
      )
    ).toContain('Too many requests')

    expect(
      sanitizeKnotportNetworkError(
        new Error('Unknown method: ucp.resources.discover'),
        'discover',
        identityTranslate
      )
    ).toBe("Couldn't load Knotport Network right now. Please try again.")
  })
})
