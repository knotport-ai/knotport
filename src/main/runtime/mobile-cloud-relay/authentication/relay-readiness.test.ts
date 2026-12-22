import { describe, expect, it } from 'vitest'
import { RelayHttpError } from '../director/relay-http-client'
import { relayRetryFloorMs, relayUnavailableReasonFor } from './relay-readiness'

describe('relayUnavailableReasonFor', () => {
  it('classifies Node and Chromium network failures the same way', () => {
    const nodeFailure = (code: string): Error =>
      new TypeError('fetch failed', { cause: Object.assign(new Error(code), { code }) })
    expect(relayUnavailableReasonFor(nodeFailure('SELF_SIGNED_CERT_IN_CHAIN'))).toBe(
      'tls_untrusted'
    )
    expect(relayUnavailableReasonFor(nodeFailure('UND_ERR_CONNECT_TIMEOUT'))).toBe(
      'connect_timeout'
    )
    expect(relayUnavailableReasonFor(new Error('net::ERR_CERT_AUTHORITY_INVALID'))).toBe(
      'tls_untrusted'
    )
    expect(relayUnavailableReasonFor(new Error('net::ERR_CONNECTION_TIMED_OUT'))).toBe(
      'connect_timeout'
    )
    expect(relayUnavailableReasonFor(new Error('net::ERR_BLOCKED_BY_CLIENT'))).toBe(
      'proxy_policy_unavailable'
    )
    expect(relayUnavailableReasonFor(new Error('net::ERR_PROXY_CONNECTION_FAILED'))).toBe('network')
  })

  it('tells a full plan from rate limiting, on the control channel and at assignment', () => {
    const full = new Error('relay_control_error_host_limit')
    expect(relayUnavailableReasonFor(full)).toBe('host_limit')
    expect(
      relayUnavailableReasonFor(new RelayHttpError('assignment', 403, null, 'host_limit'))
    ).toBe('host_limit')
    expect(relayUnavailableReasonFor(new RelayHttpError('assignment', 403))).toBe(
      'director_assignment_403'
    )
    expect(relayUnavailableReasonFor(new Error('relay_control_closed_4429'))).toBe('rate_limited')
    expect(relayUnavailableReasonFor(new RelayHttpError('assignment', 429))).toBe('rate_limited')
    expect(relayRetryFloorMs(full, 0)).toBe(5_000)
    expect(relayRetryFloorMs(full, 9)).toBe(30_000)
  })
})
