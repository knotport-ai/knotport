import type { ContextConnectorId } from '../../shared/context-adapters/types'
import type { ContextAdapterStatus } from './context-adapter'
import type { ContextVault } from './context-vault'
import {
  findHostAccount,
  NO_HOST_CREDENTIALS,
  sameAccount,
  type HostCredentials
} from './host-credential-resolver'

/** A provider's HTTP refusal, with the status a caller may act on. */
export class ConnectorHttpError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message)
    this.name = 'ConnectorHttpError'
  }
}

/** Where one connector's accounts and tokens come from: the host's own sign-ins, then the vault for
 *  an account the host doesn't have. */
export class ConnectorCredentials {
  constructor(
    private readonly connectorId: ContextConnectorId,
    private readonly displayName: string,
    private readonly vault: ContextVault,
    private readonly host: HostCredentials = NO_HOST_CREDENTIALS
  ) {}

  async accounts(accountId?: string): Promise<ContextAdapterStatus[]> {
    const own = await (this.host[this.connectorId]?.listAccounts() ?? Promise.resolve([])).catch(
      (error: unknown) => {
        console.warn(`[context] could not read this computer's ${this.displayName} accounts`, error)
        return []
      }
    )
    const kept = (await this.vault.listAccountsForConnector(this.connectorId)).filter(
      (record) => !own.some((account) => sameAccount(account.accountId, record.accountId))
    )
    return [
      ...own.map((account) => ({
        connectorId: this.connectorId,
        ...account,
        hostSignIn: true as const
      })),
      ...kept.map((record) => ({
        connectorId: this.connectorId,
        accountId: record.accountId,
        accountLabel: record.accountLabel,
        status: record.status
      }))
    ].filter((account) => accountId === undefined || sameAccount(account.accountId, accountId))
  }

  /** The account's token as of now. A host account that can't give one fails: an older copy of it in
   *  the vault must never outlive the host's sign-out. */
  async token(accountId: string, options?: { force?: boolean }): Promise<string> {
    const own = await findHostAccount(this.host, this.connectorId, accountId)
    if (own) {
      return own.resolver.resolve(own.account.accountId, options)
    }
    const credential = await this.vault.getCredential(this.connectorId, accountId)
    if (!credential?.accessToken) {
      throw new Error(`${this.displayName} account "${accountId}" is not connected`)
    }
    return credential.accessToken
  }

  /** Runs `call` with a live token, once more with a renewed one when the provider refused the first.
   *  A refused call did nothing, so a write is safe to repeat. */
  async withToken<T>(accountId: string, call: (token: string) => Promise<T>): Promise<T> {
    const token = await this.token(accountId)
    try {
      return await call(token)
    } catch (error) {
      if (!(error instanceof ConnectorHttpError) || error.status !== 401) {
        throw error
      }
      const renewed = await this.token(accountId, { force: true })
      if (renewed === token) {
        throw error
      }
      return call(renewed)
    }
  }
}
