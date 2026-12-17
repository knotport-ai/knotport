import type {
  BotDirectoryBlock,
  BotDirectoryFailure,
  BotDirectorySyncState
} from '../../../shared/conversations/bot-host-wire'
import { recordCompletedSpan } from '../../observability/tracer'
import { KnotportCloudRequestError } from '../../knotport-profiles/cloud-auth/profile-cloud-request-error'

export function directoryFailure(error: unknown): BotDirectoryFailure {
  if (error instanceof KnotportCloudRequestError) {
    switch (error.errorCode ?? '') {
      case 'BOT_HOST_MISMATCH':
        return 'host_mismatch'
      case 'BOT_REPRESENTATION_CHANGED':
      case 'BOT_HOST_ACTIVATION_REQUIRED':
        return 'activation_required'
      case 'BOT_OWNERSHIP_FORBIDDEN':
        return 'auth'
      default:
        break
    }
    if (error.statusCode === 401 || error.statusCode === 403) {
      return 'auth'
    }
    if (error.statusCode >= 500 || error.statusCode === 429) {
      return 'server_error'
    }
    if (error.statusCode === 408) {
      return 'network'
    }
  }
  if (
    error instanceof Error &&
    (error.name === 'TimeoutError' ||
      error.name === 'AbortError' ||
      /fetch failed|failed to fetch|network|net::ERR_|ECONN|ENOTFOUND|ETIMEDOUT/i.test(
        error.message
      ))
  ) {
    return 'network'
  }
  return 'unknown'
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
  error?: unknown
): void {
  const status = error instanceof KnotportCloudRequestError ? error.statusCode : undefined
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
      ...(status && Number.isInteger(status) && status >= 100 && status <= 599 ? { status } : {})
    }
  })
}
