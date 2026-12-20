import { expect, it } from 'vitest'
import { ChatRequestError } from '../../people/chat/chat-sync-client'
import { OwnerCommandSigningKeyError } from '../../security/owner-command-signer-storage'
import { directoryFailure, isBlockedFailure, shouldAutoRetryFailure } from './bot-directory-status'

const request = (status: number, code?: string) =>
  new ChatRequestError(status, code, null, false, null)

it.each([
  ['a mismatched host', request(403, 'BOT_HOST_MISMATCH'), 'host_mismatch'],
  ['a representation change', request(409, 'BOT_REPRESENTATION_CHANGED'), 'activation_required'],
  ['a required activation', request(403, 'BOT_HOST_ACTIVATION_REQUIRED'), 'activation_required'],
  ['a foreign owner', request(403, 'BOT_OWNERSHIP_FORBIDDEN'), 'auth'],
  ['an expired or consumed challenge', request(409, 'BOT_HOST_CHALLENGE_INVALID'), 'server_error'],
  ['a rejected token', request(401, 'UNAUTHORIZED'), 'auth'],
  ['a forbidden request', request(403), 'auth'],
  ['a request timeout', request(408), 'network'],
  ['a rate limit', request(429, 'RATE_LIMITED'), 'server_error'],
  ['a missing route', request(404), 'server_error'],
  ['a refused payload', request(400, 'INVALID_REQUEST'), 'server_error'],
  ['a server fault', request(503), 'server_error'],
  ['an aborted fetch', Object.assign(new Error('aborted'), { name: 'AbortError' }), 'network'],
  [
    'an undici failure with the socket code in its cause',
    new TypeError('fetch failed', {
      cause: Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:443'), {
        code: 'ECONNREFUSED'
      })
    }),
    'network'
  ],
  [
    'a DNS retry hint',
    Object.assign(new Error('getaddrinfo EAI_AGAIN api.example.test'), { code: 'EAI_AGAIN' }),
    'network'
  ],
  ['a closed socket', new Error('other side closed'), 'network'],
  ['an unreachable network', Object.assign(new Error('x'), { code: 'ENETUNREACH' }), 'network'],
  [
    'a malformed server payload',
    Object.assign(new Error('Invalid input'), { name: 'ZodError' }),
    'server_error'
  ],
  [
    'a signing key error',
    new OwnerCommandSigningKeyError('The installation signing key is not ready', {
      code: 'unseal_failed'
    }),
    'signing_key_unavailable'
  ],
  [
    'a safeStorage decryptString keychain error',
    new Error('Error while decrypting the ciphertext provided to safeStorage.decryptString'),
    'signing_key_unavailable'
  ],
  [
    'a wrapped keychain error in cause',
    new Error('Key load failed', {
      cause: new Error('macOS Keychain item could not be decrypted')
    }),
    'signing_key_unavailable'
  ],
  ['an unrelated error', new Error('boom'), 'unknown']
] as const)('classifies %s', (_label, error, expected) => {
  expect(directoryFailure(error)).toBe(expected)
})

it('separates failures that need a prerequisite event from those worth retrying soon', () => {
  expect(isBlockedFailure('network', null)).toBe(false)
  expect(isBlockedFailure('server_error', null)).toBe(false)
  expect(isBlockedFailure('unknown', null)).toBe(false)
  expect(isBlockedFailure('auth', null)).toBe(true)
  expect(isBlockedFailure('host_mismatch', null)).toBe(true)
  expect(isBlockedFailure('activation_required', null)).toBe(true)
  expect(isBlockedFailure('signing_key_unavailable', null)).toBe(true)
  expect(isBlockedFailure('sync_disabled', null)).toBe(true)
  expect(isBlockedFailure(null, 'account')).toBe(true)
  expect(isBlockedFailure(null, null)).toBe(false)
})

it('stops blind automatic retry loops on unrecoverable local signing-key and disabled errors', () => {
  expect(shouldAutoRetryFailure('signing_key_unavailable')).toBe(false)
  expect(shouldAutoRetryFailure('sync_disabled')).toBe(false)
  expect(shouldAutoRetryFailure('network')).toBe(true)
  expect(shouldAutoRetryFailure('server_error')).toBe(true)
  expect(shouldAutoRetryFailure('unknown')).toBe(true)
  expect(shouldAutoRetryFailure('auth')).toBe(true)
})
