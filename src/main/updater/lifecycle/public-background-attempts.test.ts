import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  BACKGROUND_RETRY_JITTER_MS,
  isRetryableDownloadFailure,
  PublicBackgroundAttempts,
  TRACKED_ATTEMPTS
} from './public-background-attempts'

const MINUTE = 60_000
const coded = (message: string, code: string): Error => Object.assign(new Error(message), { code })

describe('isRetryableDownloadFailure', () => {
  it.each([
    new Error('net::ERR_INTERNET_DISCONNECTED'),
    new Error('net::ERR_NETWORK_CHANGED'),
    new Error('Request timed out'),
    new Error('Request has been aborted by the server'),
    coded('404 Not Found', 'HTTP_ERROR_404'),
    coded('502 Bad Gateway', 'HTTP_ERROR_502'),
    coded('getaddrinfo ENOTFOUND', 'ENOTFOUND'),
    coded('read ECONNRESET', 'ECONNRESET')
  ])('repeats a failure to reach the server: %s', (error) => {
    expect(isRetryableDownloadFailure(error)).toBe(true)
  })

  it.each([
    coded('sha512 checksum mismatch, expected A, got B', 'ERR_CHECKSUM_MISMATCH'),
    new Error('Code signature at URL did not pass validation'),
    coded('no space left on device', 'ENOSPC'),
    coded('permission denied', 'EACCES'),
    new Error('Something new'),
    'net::ERR_FAILED'
  ])('waits for a new manifest or a person after anything else: %s', (error) => {
    expect(isRetryableDownloadFailure(error)).toBe(false)
  })
})

describe('PublicBackgroundAttempts', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: 0 })
    vi.spyOn(Math, 'random').mockReturnValue(0)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('waits longer after each failure, up to half an hour', () => {
    const attempts = new PublicBackgroundAttempts()
    for (const minutes of [5, 10, 20, 30, 30]) {
      expect(attempts.recordNetworkFailure('0.1.13')).toBe(minutes * MINUTE)
      vi.advanceTimersByTime(minutes * MINUTE - 1)
      expect(attempts.allows('0.1.13', 'digest')).toBe(false)
      vi.advanceTimersByTime(1)
      expect(attempts.allows('0.1.13', 'digest')).toBe(true)
    }
  })

  it('adds less than a minute of spread', () => {
    vi.mocked(Math.random).mockReturnValue(0.999_999)
    const delay = new PublicBackgroundAttempts().recordNetworkFailure('0.1.13')
    expect(delay).toBeGreaterThan(5 * MINUTE)
    expect(delay).toBeLessThan(5 * MINUTE + BACKGROUND_RETRY_JITTER_MS)
  })

  it('counts each version by itself', () => {
    const attempts = new PublicBackgroundAttempts()
    attempts.recordNetworkFailure('0.1.13')
    attempts.recordNetworkFailure('0.1.13')
    expect(attempts.allows('0.1.14', 'digest')).toBe(true)
    expect(attempts.recordNetworkFailure('0.1.14')).toBe(5 * MINUTE)
  })

  it('keeps one version waiting and refused while another keeps failing', () => {
    const attempts = new PublicBackgroundAttempts()
    attempts.refuse('0.1.12', 'broken')
    attempts.recordNetworkFailure('0.1.13')
    attempts.recordNetworkFailure('0.1.13')
    attempts.recordNetworkFailure('0.1.14')
    attempts.refuse('0.1.14', 'also broken')
    expect(attempts.allows('0.1.12', 'broken')).toBe(false)
    expect(attempts.allows('0.1.14', 'also broken')).toBe(false)
    expect(attempts.remainingMs('0.1.13')).toBe(10 * MINUTE)
    expect(attempts.recordNetworkFailure('0.1.13')).toBe(20 * MINUTE)
  })

  it('forgets the versions it has not met for longest', () => {
    const attempts = new PublicBackgroundAttempts()
    for (let patch = 0; patch <= TRACKED_ATTEMPTS; patch++) {
      attempts.recordNetworkFailure(`0.2.${patch}`)
      attempts.refuse(`0.3.${patch}`, 'broken')
    }
    expect(attempts.remainingMs('0.2.0')).toBe(0)
    expect(attempts.remainingMs('0.2.1')).toBeGreaterThan(0)
    expect(attempts.allows('0.3.0', 'broken')).toBe(true)
    expect(attempts.allows('0.3.1', 'broken')).toBe(false)
  })

  it('does not wait out a clock that moved backwards', () => {
    vi.setSystemTime(60 * MINUTE)
    const attempts = new PublicBackgroundAttempts()
    attempts.recordNetworkFailure('0.1.13')
    vi.setSystemTime(0)
    expect(attempts.remainingMs('0.1.13')).toBe(0)
  })

  it('refuses a broken archive until its digest changes or someone starts over', () => {
    const attempts = new PublicBackgroundAttempts()
    attempts.refuse('0.1.13', 'broken')
    vi.advanceTimersByTime(24 * 60 * MINUTE)
    expect(attempts.allows('0.1.13', 'broken')).toBe(false)
    expect(attempts.allows('0.1.13', 'fixed')).toBe(true)
    attempts.reset()
    expect(attempts.allows('0.1.13', 'broken')).toBe(true)
  })
})
