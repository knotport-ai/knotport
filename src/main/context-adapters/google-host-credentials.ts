import { grantedGoogleChoices, type GoogleServiceChoice } from '../../shared/google/google-scopes'
import {
  defaultGoogleTokenDeps,
  googleAccessToken,
  refreshGoogleAccount
} from '../google/google-account-tokens'
import { resolveGoogleConnect } from '../google/google-connect-slot'
import {
  listGoogleAccounts,
  readGoogleAccount,
  readGoogleDefaultAccount
} from '../google/google-credential-store'
import type { HostCredentialResolver } from './host-credential-resolver'

export type GoogleHostDeps = {
  accounts: typeof listGoogleAccounts
  defaultAccount: () => Promise<string | null>
  accessToken: (email: string) => Promise<string>
  renew: (email: string) => Promise<unknown>
  record: typeof readGoogleAccount
  disconnect: (email: string, revoke: boolean) => Promise<unknown>
}

const defaultDeps: GoogleHostDeps = {
  accounts: listGoogleAccounts,
  defaultAccount: async () => {
    const read = await readGoogleDefaultAccount()
    return 'email' in read ? read.email : null
  },
  accessToken: (email) => googleAccessToken(email),
  renew: (email) => refreshGoogleAccount(email, defaultGoogleTokenDeps, true),
  record: readGoogleAccount,
  disconnect: async (email, revoke) => {
    const connect = await resolveGoogleConnect()
    if (!connect) {
      throw new Error("This host doesn't keep Google accounts.")
    }
    return connect.disconnect(email, revoke)
  }
}

/** This computer's Google accounts that granted one service; signing one out ends it for all three. */
export function googleHostCredentials(
  service: GoogleServiceChoice,
  overrides: Partial<GoogleHostDeps> = {}
): HostCredentialResolver {
  const deps = { ...defaultDeps, ...overrides }
  return {
    listAccounts: async () => {
      const [entries, preferred] = await Promise.all([deps.accounts(), deps.defaultAccount()])
      const isDefault = (email: string) => email.toLowerCase() === preferred?.toLowerCase()
      return entries
        .flatMap((entry) =>
          'record' in entry && grantedGoogleChoices(entry.record.grantedScopes).includes(service)
            ? [entry.record]
            : []
        )
        .sort((a, b) => Number(isDefault(b.email)) - Number(isDefault(a.email)))
        .map((record) => ({
          accountId: record.email,
          accountLabel: record.email,
          ...(record.status === 'connected'
            ? { status: 'connected' as const }
            : {
                status: 'needs_reauth' as const,
                ...(record.reason ? { lastError: record.reason } : {})
              })
        }))
    },
    resolve: async (accountId, options) => {
      if (options?.force) {
        await deps.renew(accountId)
      }
      return deps.accessToken(accountId)
    },
    disconnect: async (accountId, { revoke }) => {
      await deps.disconnect(accountId, revoke)
    },
    // Without a refresh token an old copy is dead within the hour, whoever made it.
    isCopy: async (accountId, record) => {
      const own = await deps.record(accountId)
      return (
        !record.refreshToken ||
        record.refreshToken === own?.refreshToken ||
        record.accessToken === own?.accessToken
      )
    }
  }
}
