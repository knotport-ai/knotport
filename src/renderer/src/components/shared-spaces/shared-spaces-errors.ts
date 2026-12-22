import type { Translate } from '@/i18n/use-translate'

export type CollaborationErrorCode =
  | 'INVALID_REQUEST'
  | 'NOT_FOUND'
  | 'FORBIDDEN'
  | 'EXPIRED'
  | 'TOO_LARGE'
  | 'RATE_LIMITED'
  | 'VERSION_CONFLICT'
  | 'OPERATION_CONFLICT'
  | 'FILE_VERSION_CONFLICT'
  | 'OFFLINE'
  | 'UNAVAILABLE'
  | 'NOT_SIGNED_IN'
  | 'SELECTION_CHANGED'
  | 'OPEN_FAILED'
  | 'ACCOUNT_CHANGED'
  | 'UPLOAD_LIMIT'

/** Codes main reports under other names. */
const ALIASES: Record<string, CollaborationErrorCode> = {
  COLLABORATION_UNAVAILABLE: 'UNAVAILABLE',
  COLLABORATION_REQUEST_FAILED: 'OFFLINE'
}

const STATUS_CODES: Record<number, CollaborationErrorCode> = {
  400: 'INVALID_REQUEST',
  401: 'NOT_SIGNED_IN',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  410: 'EXPIRED',
  413: 'TOO_LARGE',
  429: 'RATE_LIMITED',
  503: 'UNAVAILABLE'
}

const KNOWN_CODES: ReadonlySet<string> = new Set<CollaborationErrorCode>([
  'INVALID_REQUEST',
  'NOT_FOUND',
  'FORBIDDEN',
  'EXPIRED',
  'TOO_LARGE',
  'RATE_LIMITED',
  'VERSION_CONFLICT',
  'OPERATION_CONFLICT',
  'FILE_VERSION_CONFLICT',
  'OFFLINE',
  'UNAVAILABLE',
  'NOT_SIGNED_IN',
  'SELECTION_CHANGED',
  'OPEN_FAILED',
  'ACCOUNT_CHANGED',
  'UPLOAD_LIMIT'
])

function isKnownCode(value: string): value is CollaborationErrorCode {
  return KNOWN_CODES.has(value)
}

function isErrorRecord(error: unknown): error is Record<string, unknown> {
  return error !== null && typeof error === 'object'
}

/** Reads `code`/`errorCode`/`statusCode` from whatever the IPC layer threw. */
export function collaborationErrorCode(error: unknown): CollaborationErrorCode | null {
  if (!isErrorRecord(error)) {
    return null
  }
  for (const key of ['code', 'errorCode']) {
    const value = error[key]
    const upper = typeof value === 'string' ? value.toUpperCase() : ''
    const alias = ALIASES[upper]
    if (alias) {
      return alias
    }
    if (isKnownCode(upper)) {
      return upper
    }
  }
  const status = error.statusCode ?? error.status
  if (typeof status === 'number') {
    return STATUS_CODES[status] ?? (status >= 500 ? 'UNAVAILABLE' : null)
  }
  const message = error.message
  if (
    typeof message === 'string' &&
    /fetch failed|network|offline|ENOTFOUND|ECONNREFUSED/i.test(message)
  ) {
    return 'OFFLINE'
  }
  return null
}

export function collaborationErrorMessage(
  error: unknown,
  t: Translate,
  context: 'invite' | 'file' | 'space' | 'members' = 'space'
): string {
  switch (collaborationErrorCode(error)) {
    case 'NOT_FOUND':
      return context === 'invite'
        ? t(
            'sharedSpaces.error.inviteGone',
            'This invitation is no longer available. Ask the owner for a new one.'
          )
        : t('sharedSpaces.error.notFound', 'This item is no longer shared with you.')
    case 'FORBIDDEN':
      return t('sharedSpaces.error.forbidden', 'Your access does not allow this.')
    case 'EXPIRED':
      return context === 'invite'
        ? t(
            'sharedSpaces.error.inviteExpired',
            'This invitation expired. Ask the owner for a new one.'
          )
        : t('sharedSpaces.error.uploadExpired', 'The upload expired. Add the version again.')
    case 'TOO_LARGE':
      return t(
        'sharedSpaces.error.tooLarge',
        'The file is larger than a group allows (25 MB per version).'
      )
    case 'RATE_LIMITED':
      return t('sharedSpaces.error.rateLimited', 'Too many requests. Wait a moment and try again.')
    case 'VERSION_CONFLICT':
      return t(
        'sharedSpaces.error.versionConflict',
        'Someone changed this at the same time. Review the latest state and try again.'
      )
    case 'OPERATION_CONFLICT':
      return t(
        'sharedSpaces.error.operationConflict',
        'This request was already used for a different change. Try again.'
      )
    case 'OFFLINE':
      return t(
        'sharedSpaces.error.offline',
        'Knotport could not reach the server. Check your connection and try again.'
      )
    case 'UNAVAILABLE':
      return t(
        'sharedSpaces.error.unavailable',
        'Shared files and docs are not available on this server right now.'
      )
    case 'SELECTION_CHANGED':
      return t(
        'sharedSpaces.error.selectionChanged',
        'The file changed after you chose it. Choose it again.'
      )
    case 'OPEN_FAILED':
      return t('sharedSpaces.error.openFailed', 'No app on this computer could open the file.')
    case 'UPLOAD_LIMIT':
      return t(
        'sharedSpaces.error.uploadLimit',
        'Two of your uploads to this group are still unfinished. They clear within a day; try again later.'
      )
    case 'ACCOUNT_CHANGED':
      return t('sharedSpaces.error.accountChanged', 'You switched accounts. Try again.')
    case 'NOT_SIGNED_IN':
      return t('sharedSpaces.error.signedOut', 'Sign in to Knotport to use shared files and docs.')
    case null:
    case 'FILE_VERSION_CONFLICT':
    case 'INVALID_REQUEST':
      return error instanceof Error && error.message
        ? error.message
        : t('sharedSpaces.error.generic', 'Something went wrong. Try again.')
  }
}
