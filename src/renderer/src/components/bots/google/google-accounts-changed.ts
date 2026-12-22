// A Google sign-in or sign-out made anywhere shows at once on every open Connections list.
import { announceConnectionsChange } from '../../settings/integrations/connections-changed'
import type { GoogleHostView } from './google-connect-client'

/** The accounts a status shows and their state; null until one is read. */
const signedInTo = (view: GoogleHostView | undefined): string | null =>
  view?.status === 'ready'
    ? JSON.stringify(view.google.accounts.map(({ email, status }) => [email, status]))
    : null

export function announceGoogleAccounts(
  before: GoogleHostView | undefined,
  after: GoogleHostView
): void {
  const known = signedInTo(before)
  if (known !== null && known !== signedInTo(after)) {
    announceConnectionsChange()
  }
}
