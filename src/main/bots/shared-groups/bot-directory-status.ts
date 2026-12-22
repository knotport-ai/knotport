import type {
  BotDirectoryBlock,
  BotDirectoryFailure,
  BotDirectorySyncState
} from '../../../shared/conversations/bot-host-wire'
import type { BotDirectoryRegistration } from './bot-directory-register-payload'
import { recordCompletedSpan } from '../../observability/tracer'
import { KnotportCloudRequestError } from '../../knotport-profiles/cloud-auth/profile-cloud-request-error'
import { OwnerCommandSigningKeyError } from '../../security/owner-command-signer-storage'

// Undici and Node socket errors: `fetch failed` wraps the real code in `cause`.
const NETWORK_MESSAGE =
  /fetch failed|failed to fetch|network|net::ERR_|ECONN|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|EPIPE|EHOSTUNREACH|ENETUNREACH|ENETDOWN|socket hang up|other side closed|UND_ERR_|\bterminated\b/i
const NETWORK_ERROR_NAMES = new Set(['TimeoutError', 'AbortError'])
const SIGNING_KEY_OR_KEYCHAIN_MESSAGE =
  /safeStorage|decryptString|encryptString|os_crypt|keychain|secret\s*store/i
const MAX_CAUSE_DEPTH = 4
const SAFE_TRACE_ERROR_NAMES = new Set([
  'OwnerCommandSigningKeyError',
  'ChatRequestError',
  'KnotportCloudRequestError',
  'ZodError',
  'TypeError',
  'SyntaxError',
  'RangeError',
  'AbortError',
  'TimeoutError',
  'Error'
])

function isNetworkError(error: unknown, depth = 0): boolean {
  if (!(error instanceof Error) || depth > MAX_CAUSE_DEPTH) {
    return false
  }
  if (NETWORK_ERROR_NAMES.has(error.name) || NETWORK_MESSAGE.test(error.message)) {
    return true
  }
  const code = Reflect.get(error, 'code')
  if (typeof code === 'string' && NETWORK_MESSAGE.test(code)) {
    return true
  }
  return isNetworkError(error.cause, depth + 1)
}

function isSigningKeyOrKeychainError(error: unknown, depth = 0): boolean {
  if (!(error instanceof Error) || depth > MAX_CAUSE_DEPTH) {
    return false
  }
  if (
    error instanceof OwnerCommandSigningKeyError ||
    error.name === 'OwnerCommandSigningKeyError'
  ) {
    return true
  }
  if (SIGNING_KEY_OR_KEYCHAIN_MESSAGE.test(error.message)) {
    return true
  }
  return isSigningKeyOrKeychainError(error.cause, depth + 1)
}

function sanitizedTraceErrorName(error: unknown): string | undefined {
  if (!(error instanceof Error)) {
    return undefined
  }
  return SAFE_TRACE_ERROR_NAMES.has(error.name) ? error.name : 'Error'
}

export function directoryFailure(error: unknown): BotDirectoryFailure {
  if (error instanceof KnotportCloudRequestError) {
    switch (error.errorCode ?? '') {
      case 'BOT_HOST_MISMATCH':
        return 'host_mismatch'
      case 'BOT_REPRESENTATION_CHANGED':
      case 'BOT_HOST_ACTIVATION_REQUIRED':
      case 'BOT_HOST_SIGN_IN_REQUIRED':
        return 'activation_required'
      case 'BOT_OWNERSHIP_FORBIDDEN':
        return 'auth'
      case 'BOT_HOST_CHALLENGE_INVALID':
        // The one-time challenge expired or was consumed by a concurrent session. Not an identity problem.
        return 'server_error'
      default:
        break
    }
    if (error.statusCode === 401 || error.statusCode === 403) {
      return 'auth'
    }
    if (error.statusCode === 408) {
      return 'network'
    }
    // 429, 5xx and every other refused request: the server, not this installation, decides.
    if (error.statusCode >= 400) {
      return 'server_error'
    }
  }
  if (isSigningKeyOrKeychainError(error)) {
    return 'signing_key_unavailable'
  }
  if (isNetworkError(error)) {
    return 'network'
  }
  if (error instanceof Error && error.name === 'ZodError') {
    // The server answered with a payload this build cannot read.
    return 'server_error'
  }
  return 'unknown'
}

/**
 * A blocked failure needs a prerequisite event (sign-in, host switch, account change, or local
 * signing-key recovery) before a retry can succeed. Everything else is transient.
 */
export function isBlockedFailure(
  failure: BotDirectoryFailure | null,
  blockedBy: BotDirectoryBlock | null
): boolean {
  return (
    blockedBy !== null ||
    failure === 'auth' ||
    failure === 'host_mismatch' ||
    failure === 'activation_required' ||
    failure === 'signing_key_unavailable' ||
    failure === 'sync_disabled'
  )
}

/** Unrecoverable local failures must not spin in blind 60-second automatic retry loops. */
export function shouldAutoRetryFailure(failure: BotDirectoryFailure | null): boolean {
  return failure !== 'signing_key_unavailable' && failure !== 'sync_disabled'
}

/** Healthy registrations renew inside the server's 40 second host lease. */
export const DIRECTORY_KEEPALIVE_MS = 25_000
const MAX_BLOCKED_RETRY_MS = 120_000
// Startup races (bot store, first token refresh) resolve within seconds.
export const DIRECTORY_RETRY_MS = 2_000
const MAX_RETRY_MS = 60_000

/**
 * Delay before the next automatic pass after a failure. Transient failures double from a short
 * base and cap at one minute; blocked failures wait for their prerequisite event and only poll on
 * the slow keepalive schedule in case it happened out of band (another device, a server repair).
 */
export function directoryRetryDelayMs(input: {
  failure: BotDirectoryFailure | null
  blockedBy: BotDirectoryBlock | null
  failures: number
  keepaliveMs?: number
  retryMs?: number
}): number {
  const attempt = Math.max(0, input.failures - 1)
  if (isBlockedFailure(input.failure, input.blockedBy)) {
    const base = input.keepaliveMs ?? DIRECTORY_KEEPALIVE_MS
    return Math.min(base * 2 ** Math.min(attempt, 4), MAX_BLOCKED_RETRY_MS)
  }
  return Math.min((input.retryMs ?? DIRECTORY_RETRY_MS) * 2 ** Math.min(attempt, 5), MAX_RETRY_MS)
}

export function blockForFailure(failure: BotDirectoryFailure | null): BotDirectoryBlock | null {
  if (failure === 'host_mismatch') {
    return 'host'
  }
  if (failure === 'activation_required' || failure === 'auth') {
    return 'sign-in'
  }
  return null
}

export function blockFailure(block: BotDirectoryBlock | null): BotDirectoryFailure | null {
  if (block === 'host') {
    return 'host_mismatch'
  }
  return block ? 'auth' : null
}

export function traceDirectorySync(
  state: BotDirectorySyncState,
  failure: BotDirectoryFailure | null,
  localCount: number,
  registeredCount: number,
  accountMatch: boolean,
  error?: unknown,
  retryInMs?: number | null,
  refused?: BotDirectoryRegistration['refused']
): void {
  const status = error instanceof KnotportCloudRequestError ? error.statusCode : undefined
  const errorName = sanitizedTraceErrorName(error)
  const errorCode =
    error instanceof OwnerCommandSigningKeyError && error.code ? error.code : undefined
  if (state === 'failed' && failure === 'signing_key_unavailable') {
    console.warn('[bot-directory-sync] Local signing key unavailable; pausing automatic retries', {
      failure,
      ...(errorName ? { errorName } : {}),
      ...(errorCode ? { errorCode } : {})
    })
  }
  recordCompletedSpan({
    name: 'people.botDirectory.sync',
    durationMs: 0,
    attributes: {
      state,
      localCount,
      registeredCount,
      skippedCount: Math.max(0, localCount - registeredCount),
      accountMatch,
      ...(failure ? { failure } : {}),
      ...(errorName ? { errorName } : {}),
      ...(errorCode ? { errorCode } : {}),
      ...(status && Number.isInteger(status) && status >= 100 && status <= 599 ? { status } : {}),
      ...(typeof retryInMs === 'number' ? { retryInMs } : {}),
      ...(refused
        ? {
            refusedBotIds: [...refused.ids],
            refusedBots: refused.bots?.map(({ botId, reason }) => `${botId}:${reason}`) ?? []
          }
        : {})
    }
  })
}
