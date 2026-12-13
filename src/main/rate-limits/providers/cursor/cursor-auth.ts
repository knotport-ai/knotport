export type CursorAuthSource = 'cli' | 'desktop'

export type CursorIdentity = {
  email: string | null
  displayName: string | null
  membershipType: string | null
  subscriptionStatus: string | null
}

export type CursorAuthSession = CursorIdentity & {
  source: CursorAuthSource
}

export type CursorAuthReadResult =
  | { status: 'missing' }
  | { status: 'error'; error: string }
  | { status: 'ok'; session: CursorAuthSession }

/** Do not scrape Cursor Keychain, Linux Secret Service, Windows DPAPI, or Desktop SQLite stores. */
export async function readCursorAuthSession(_options?: {
  retryLinuxKeyringError?: boolean
}): Promise<CursorAuthReadResult> {
  return { status: 'missing' }
}
