// The Knotport web console, where team and admin settings are managed. The desktop only links to it;
// main opens the page in the system browser through a single-use ticket URL from auth.
import type { KnotportProfileAuthStatus } from './knotport-profiles/knotport-profiles'

/** The capability auth sets for accounts that can use the web console. */
export const KNOTPORT_CLOUD_CONSOLE_CAPABILITY = 'billing'

const KNOTPORT_CLOUD_CONSOLE_SECTIONS = ['home'] as const
export type KnotportCloudConsoleSection = (typeof KNOTPORT_CLOUD_CONSOLE_SECTIONS)[number]

export type KnotportCloudConsoleOpenArgs = { section: KnotportCloudConsoleSection }

export type KnotportCloudConsoleOpenResult =
  /** `ticketError`: a signed-in desktop's ticket failed or pointed off the allowed origins. */
  | { status: 'opened'; signedIn: boolean; ticketError?: 'failed' | 'rejected' }
  | { status: 'unconfigured' }
  | { status: 'failed'; error: string }

export function isKnotportCloudConsoleSection(
  value: unknown
): value is KnotportCloudConsoleSection {
  return KNOTPORT_CLOUD_CONSOLE_SECTIONS.some((section) => section === value)
}

/** UI only: the console re-checks access server side. */
export function isKnotportCloudConsoleAvailable(auth: KnotportProfileAuthStatus | null): boolean {
  return (
    auth?.state === 'connected' &&
    auth.capabilities?.flags[KNOTPORT_CLOUD_CONSOLE_CAPABILITY] === true
  )
}
