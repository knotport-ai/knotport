// The accounts this computer is signed in to, read where they already live: gh's own login, Knotport's
// Linear workspaces and its Google accounts. Connectors refer to them and never keep a copy, so one
// refresh or one sign-out is every bot's and every client's at once.
import type {
  ContextConnectionStatus,
  ContextConnectorId
} from '../../shared/context-adapters/types'
import type { ContextVaultCredentialRecord } from './context-vault-crypto'

/** What anyone may read about a host account. It has no token field, so none can leak from a list. */
export type HostAccount = {
  accountId: string
  accountLabel: string
  status: Extract<ContextConnectionStatus, 'connected' | 'needs_reauth'>
  lastError?: string
}

export type HostCredentialResolver = {
  /** The host's own default account first. */
  listAccounts: () => Promise<readonly HostAccount[]>
  /** The account's token as of now. `force`: the provider refused the last one, so renew it first. */
  resolve: (accountId: string, options?: { force?: boolean }) => Promise<string>
  /** Signs the account out of this computer; `revoke` also ends the grant at the provider. */
  disconnect: (accountId: string, options: { revoke: boolean }) => Promise<void>
  /** Whether a vault record of this account was made from the host's sign-in, not typed by the owner. */
  isCopy: (accountId: string, record: ContextVaultCredentialRecord) => Promise<boolean>
  /** Adds an account to the host's own store, where it keeps typed keys. Returns its account id. */
  connect?: (token: string) => Promise<string>
}

/** The host's stores by connector; a connector without one keeps its credential in the vault. */
export type HostCredentials = Readonly<Partial<Record<string, HostCredentialResolver>>>

/** A host that shares no sign-ins: every connector is on its own. */
export const NO_HOST_CREDENTIALS: HostCredentials = {}

export function sameAccount(left: string, right: string): boolean {
  return left.trim().toLowerCase() === right.trim().toLowerCase()
}

export async function findHostAccount(
  host: HostCredentials,
  connectorId: ContextConnectorId,
  accountId: string
): Promise<{ resolver: HostCredentialResolver; account: HostAccount } | null> {
  const resolver = host[connectorId]
  const account = (await resolver?.listAccounts())?.find((entry) =>
    sameAccount(entry.accountId, accountId)
  )
  return resolver && account ? { resolver, account } : null
}
