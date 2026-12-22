import type { ContextConnectorId } from '../../shared/context-adapters/types'
import type { ContextVault } from './context-vault'
import { sameAccount, type HostCredentials } from './host-credential-resolver'

const COPIED_CONNECTORS = ['github', 'linear', 'gmail'] as const

export type RemovedVaultCopy = { connectorId: ContextConnectorId; accountId: string }

/**
 * Deletes the token copies older versions left in the vault for accounts this computer is signed in
 * to. A token the owner typed stays, as does everything for an account the host doesn't have. Safe to
 * run any number of times: with nothing to remove it only lists the vault.
 */
export async function removeCopiedHostCredentials(
  vault: ContextVault,
  host: HostCredentials
): Promise<RemovedVaultCopy[]> {
  const removed: RemovedVaultCopy[] = []
  for (const connectorId of COPIED_CONNECTORS) {
    const resolver = host[connectorId]
    const kept = resolver ? await vault.listAccountsForConnector(connectorId) : []
    if (!resolver || kept.length === 0) {
      continue
    }
    try {
      const own = await resolver.listAccounts()
      for (const { accountId } of kept) {
        const account = own.find((entry) => sameAccount(entry.accountId, accountId))
        const record = account ? await vault.getCredential(connectorId, accountId) : null
        if (account && record && (await resolver.isCopy(account.accountId, record))) {
          await vault.removeCredential(connectorId, accountId)
          removed.push({ connectorId, accountId })
        }
      }
    } catch (error) {
      // Unsure what the host has: every record stays, and the next start looks again.
      console.warn(`[context] could not check the vault for copied ${connectorId} tokens`, error)
    }
  }
  return removed
}
